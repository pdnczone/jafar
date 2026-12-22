package discover

import (
	"context"
	"crypto/tls"
	"fmt"
	"math"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/snihunter/sni-probe/internal/types"
)

func ExpandCIDR(cidr string) ([]string, error) {
	ip, ipNet, err := net.ParseCIDR(strings.TrimSpace(cidr))
	if err != nil {
		return nil, fmt.Errorf("invalid CIDR %q: %w", cidr, err)
	}
	ip4 := ip.To4()
	if ip4 == nil {
		return nil, fmt.Errorf("only IPv4 CIDRs are supported in Discover mode")
	}

	ones, bits := ipNet.Mask.Size()
	if bits-ones > 10 {
		return nil, fmt.Errorf("CIDR range too large (max /22 = 1024 hosts) to prevent abusive scanning")
	}

	var ips []string
	for cur := ip4.Mask(ipNet.Mask); ipNet.Contains(cur); incIP(cur) {
		ips = append(ips, cur.String())
	}
	// Strip network & broadcast addresses for subnets smaller than /31
	if len(ips) > 2 {
		ips = ips[1 : len(ips)-1]
	}
	return ips, nil
}

func incIP(ip net.IP) {
	for j := len(ip) - 1; j >= 0; j-- {
		ip[j]++
		if ip[j] > 0 {
			break
		}
	}
}

func Run(
	ctx context.Context,
	job types.DiscoverJob,
	emit func(types.ProbeEvent),
) error {
	ips, err := ExpandCIDR(job.CIDR)
	if err != nil {
		return err
	}

	rateLimit := job.RateLimit
	if rateLimit <= 0 {
		rateLimit = 20
	}
	workers := job.Workers
	if workers <= 0 {
		workers = 16
	}
	timeout := time.Duration(job.TimeoutSec) * time.Second
	if timeout <= 0 {
		timeout = 3 * time.Second
	}

	ticker := time.NewTicker(time.Second / time.Duration(rateLimit))
	defer ticker.Stop()

	jobs := make(chan string, workers)
	var wg sync.WaitGroup
	var mu sync.Mutex
	completed := 0
	total := len(ips)

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for targetIP := range jobs {
				if ctx.Err() != nil {
					return
				}
				res := probeIP(ctx, targetIP, timeout)
				mu.Lock()
				completed++
				cur := completed
				mu.Unlock()

				if res != nil {
					emit(types.ProbeEvent{
						Type:           "discover",
						Completed:      cur,
						Total:          total,
						DiscoverResult: res,
					})
				} else if cur%10 == 0 || cur == total {
					emit(types.ProbeEvent{
						Type:      "progress",
						Stage:     "discover",
						Completed: cur,
						Total:     total,
					})
				}
			}
		}()
	}

	for _, ip := range ips {
		select {
		case <-ctx.Done():
			close(jobs)
			wg.Wait()
			return nil
		case <-ticker.C:
			select { // the workers stop on cancel; never block on them
			case <-ctx.Done():
			case jobs <- ip:
			}
		}
	}
	close(jobs)
	wg.Wait()

	emit(types.ProbeEvent{
		Type:      "done",
		Completed: total,
		Total:     total,
	})
	return nil
}

func probeIP(ctx context.Context, ip string, timeout time.Duration) *types.DiscoverResult {
	start := time.Now()
	dialer := &net.Dialer{Timeout: timeout}
	raw, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(ip, "443"))
	if err != nil {
		return nil
	}
	defer raw.Close()
	_ = raw.SetDeadline(time.Now().Add(timeout))

	tlsConn := tls.Client(raw, &tls.Config{
		MinVersion:         tls.VersionTLS13,
		NextProtos:         []string{"h2", "http/1.1"},
		CurvePreferences:   []tls.CurveID{tls.X25519},
		InsecureSkipVerify: true,
	})
	if err := tlsConn.HandshakeContext(ctx); err != nil {
		return nil
	}
	latency := math.Round((float64(time.Since(start).Microseconds())/1000.0)*100) / 100

	state := tlsConn.ConnectionState()
	if state.Version != tls.VersionTLS13 || state.NegotiatedProtocol != "h2" {
		return nil
	}
	if len(state.PeerCertificates) == 0 {
		return nil
	}
	leaf := state.PeerCertificates[0]
	if time.Now().After(leaf.NotAfter) {
		return nil
	}

	seen := make(map[string]struct{})
	var domains []string
	for _, san := range leaf.DNSNames {
		d := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(san)), "*.")
		if d == "" || !strings.Contains(d, ".") {
			continue
		}
		if _, ok := seen[d]; !ok {
			seen[d] = struct{}{}
			domains = append(domains, d)
		}
	}
	if len(domains) == 0 {
		return nil
	}

	issuer := leaf.Issuer.CommonName
	if issuer == "" && len(leaf.Issuer.Organization) > 0 {
		issuer = leaf.Issuer.Organization[0]
	}

	return &types.DiscoverResult{
		IP:         ip,
		Domains:    domains,
		TlsVersion: "TLS 1.3",
		Alpn:       state.NegotiatedProtocol,
		Issuer:     issuer,
		LatencyMs:  latency,
	}
}
