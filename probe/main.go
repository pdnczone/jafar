package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/snihunter/sni-probe/internal/discover"
	"github.com/snihunter/sni-probe/internal/dns"
	"github.com/snihunter/sni-probe/internal/httpcheck"
	"github.com/snihunter/sni-probe/internal/reality"
	"github.com/snihunter/sni-probe/internal/responder"
	"github.com/snihunter/sni-probe/internal/scoring"
	"github.com/snihunter/sni-probe/internal/tcp"
	"github.com/snihunter/sni-probe/internal/tlsprobe"
	"github.com/snihunter/sni-probe/internal/types"
)

const Version = "0.2.0"

var emitMu sync.Mutex

func emit(ev types.ProbeEvent) {
	emitMu.Lock()
	defer emitMu.Unlock()
	b, err := json.Marshal(ev)
	if err != nil {
		return
	}
	_, _ = os.Stdout.Write(append(b, '\n'))
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: sni-probe <scan|responder|discover|version>")
		os.Exit(2)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	switch os.Args[1] {
	case "version":
		fmt.Println(Version)
	case "scan":
		if err := runScan(ctx); err != nil {
			emit(types.ProbeEvent{Type: "error", Message: err.Error()})
			os.Exit(1)
		}
	case "responder":
		fs := flag.NewFlagSet("responder", flag.ExitOnError)
		port := fs.Int("port", 443, "TCP port to listen on")
		payload := fs.Int("payload", 512*1024, "Bytes to stream per test connection")
		maxMinutes := fs.Int("max-minutes", 20, "Auto-exit safety timeout in minutes")
		_ = fs.Parse(os.Args[2:])
		if err := runResponder(ctx, *port, *payload, *maxMinutes); err != nil {
			emit(types.ProbeEvent{Type: "error", Message: err.Error()})
			os.Exit(1)
		}
	case "discover":
		if err := runDiscover(ctx); err != nil {
			emit(types.ProbeEvent{Type: "error", Message: err.Error()})
			os.Exit(1)
		}
	default:
		fmt.Fprintf(os.Stderr, "unknown command: %s\n", os.Args[1])
		os.Exit(2)
	}
}

func runResponder(ctx context.Context, port, payloadBytes, maxMinutes int) error {
	rCtx, cancel := context.WithTimeout(ctx, time.Duration(maxMinutes)*time.Minute)
	defer cancel()

	// Exit cleanly if stdin closes (SSH session terminated)
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		cancel()
	}()

	srv, err := responder.New(port, payloadBytes)
	if err != nil {
		return err
	}
	return srv.Run(rCtx, func(actualPort int) {
		emit(types.ProbeEvent{Type: "responder_ready", Port: actualPort})
	})
}

func runDiscover(ctx context.Context) error {
	var job types.DiscoverJob
	if err := json.NewDecoder(os.Stdin).Decode(&job); err != nil {
		return fmt.Errorf("invalid discover job JSON: %w", err)
	}
	return discover.Run(ctx, job, emit)
}

func runScan(ctx context.Context) error {
	var job types.ScanJob
	if err := json.NewDecoder(os.Stdin).Decode(&job); err != nil {
		return fmt.Errorf("invalid scan job JSON: %w", err)
	}
	if job.Workers <= 0 {
		job.Workers = 10
	}
	if job.TimeoutSec <= 0 {
		job.TimeoutSec = 6
	}
	if job.TcpAttempts <= 0 {
		job.TcpAttempts = 3
	}
	if job.Vantage == "" {
		job.Vantage = "iran_vps"
	}

	timeout := time.Duration(job.TimeoutSec) * time.Second
	total := len(job.Domains)

	ch := make(chan string, job.Workers)
	var wg sync.WaitGroup
	var mu sync.Mutex
	completed := 0

	for i := 0; i < job.Workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for domain := range ch {
				if ctx.Err() != nil {
					return
				}
				mu.Lock()
				done := completed
				mu.Unlock()
				emit(types.ProbeEvent{
					Type:      "progress",
					Domain:    domain,
					Stage:     "probing",
					Completed: done,
					Total:     total,
				})
				res := probeDomain(ctx, domain, job, timeout)
				mu.Lock()
				completed++
				cur := completed
				mu.Unlock()
				emit(types.ProbeEvent{
					Type:      "result",
					Domain:    domain,
					Completed: cur,
					Total:     total,
					Result:    &res,
				})
			}
		}()
	}

feed:
	for _, d := range job.Domains {
		// The workers stop on cancel, so a plain send could block forever and
		// leave the probe running on the server.
		select {
		case <-ctx.Done():
			break feed
		case ch <- d:
		}
	}
	close(ch)
	wg.Wait()

	emit(types.ProbeEvent{
		Type:      "done",
		Completed: completed,
		Total:     total,
	})
	return nil
}

func probeDomain(ctx context.Context, domain string, job types.ScanJob, timeout time.Duration) types.SniProbeResult {
	out := types.SniProbeResult{
		Domain:      domain,
		Vantage:     job.Vantage,
		ResolvedIPs: []string{},
		DpiStatus:   "ok",
	}

	applyScore := func() types.SniProbeResult {
		weights := scoring.DefaultWeights()
		if job.Weights != nil {
			weights = *job.Weights
		}
		var hist *float64
		if job.HistoricalStability != nil {
			if v, ok := job.HistoricalStability[domain]; ok {
				val := v
				hist = &val
			}
		}
		scored := scoring.Evaluate(
			scoring.Input{
				DpiStatus:               out.DpiStatus,
				TlsVersion:              out.TlsVersion,
				TlsKeyExchange:          out.TlsKeyExchange,
				TlsAlpn:                 out.TlsAlpn,
				CertValid:               out.CertValid,
				CertSanMatch:            out.CertSanMatch,
				TcpAvgMs:                out.TcpAvgMs,
				TcpJitterMs:             out.TcpJitterMs,
				HttpStatus:              out.HttpStatus,
				HttpRedirectCrossDomain: out.HttpRedirectCrossDomain,
				RealitySuccessRate:      out.RealitySuccessRate,
				RealityThroughputKbps:   out.RealityThroughputKbps,
			},
			nil,
			weights,
			scoring.Context{
				ForeignASN:          job.ForeignASN,
				ForeignCountry:      job.ForeignCountry,
				HistoricalStability: hist,
			},
		)
		out.Eligible = scored.Eligible
		out.DisqualifyReason = scored.DisqualifyReason
		out.Score = scored.Score
		out.RecommendationReason = scored.RecommendationReason
		return out
	}

	// 1. DNS (system + DoH)
	dnsRes := dns.Resolve(ctx, domain, job.DohURL, timeout)
	out.ResolvedIPs = dnsRes.IPs
	out.DnsPoisoned = dnsRes.DnsPoisoned
	if len(dnsRes.IPs) == 0 {
		if dnsRes.DnsPoisoned {
			out.DpiStatus = "dns_poison"
		} else {
			out.DpiStatus = "dns_error"
		}
		out.Error = "DNS resolution returned no public IPv4 addresses"
		return applyScore()
	}

	primaryIP := dnsRes.IPs[0]

	// 2. TCP :443 latency & jitter
	tcpRes := tcp.Measure(ctx, net.JoinHostPort(primaryIP, "443"), job.TcpAttempts, timeout)
	out.TcpMinMs = tcpRes.MinMs
	out.TcpAvgMs = tcpRes.AvgMs
	out.TcpJitterMs = tcpRes.JitterMs
	if !tcpRes.Reachable {
		out.DpiStatus = tcpRes.DpiStatus
		out.Error = "TCP :443 unreachable (" + tcpRes.DpiStatus + ")"
		return applyScore()
	}

	// 3. TLS 1.3 + X25519 + ALPN h2 + Cert + OCSP
	tlsRes := tlsprobe.Probe(ctx, primaryIP, domain, timeout)
	out.TlsVersion = tlsRes.Version
	out.TlsKeyExchange = tlsRes.KeyExchange
	out.TlsAlpn = tlsRes.Alpn
	out.CertValid = tlsRes.CertValid
	out.CertSanMatch = tlsRes.CertSanMatch
	out.CertIssuer = tlsRes.CertIssuer
	out.CertExpiry = tlsRes.CertExpiry
	out.OcspStapling = tlsRes.OcspStapling
	if tlsRes.DpiStatus != "ok" {
		out.DpiStatus = tlsRes.DpiStatus
		out.Error = tlsRes.Err
		return applyScore()
	}

	// 4. HTTP status & cross-domain redirect check
	httpRes := httpcheck.Check(ctx, primaryIP, domain, timeout)
	out.HttpStatus = httpRes.StatusCode
	out.HttpRedirectCrossDomain = httpRes.RedirectCrossDomain

	// 5. REALITY Path Test (uTLS Chrome fingerprint to Foreign VPS IP:port)
	if job.ForeignHost != "" {
		rRes := reality.TestPath(
			ctx,
			job.ForeignHost,
			job.ForeignPort,
			domain,
			job.RealityMode,
			job.RealityAttempts,
			job.PayloadBytes,
			timeout,
		)
		rate := rRes.SuccessRate
		out.RealitySuccessRate = &rate
		out.RealityAvgMs = rRes.AvgMs
		out.RealityThroughputKbps = rRes.ThroughputKbps
		if rate == 0 && rRes.LastDpiStatus != "ok" {
			out.DpiStatus = rRes.LastDpiStatus
		}
	}

	return applyScore()
}
