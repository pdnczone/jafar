package dns

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Result struct {
	IPs         []string
	DnsPoisoned bool
}

type dohResponse struct {
	Answer []struct {
		Type int    `json:"type"`
		Data string `json:"data"`
	} `json:"Answer"`
}

// Known sinkhole / poisoned prefixes (e.g., 10.10.34.x in Iran)
func isSinkholeIP(ipStr string) bool {
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return true
	}
	if strings.HasPrefix(ipStr, "10.10.34.") {
		return true
	}
	return ip.IsPrivate() || ip.IsLoopback() || ip.IsUnspecified()
}

func Resolve(ctx context.Context, domain string, dohURL string, timeout time.Duration) Result {
	sysCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var sysIPs []string
	addrs, err := net.DefaultResolver.LookupIPAddr(sysCtx, domain)
	if err == nil {
		for _, a := range addrs {
			if v4 := a.IP.To4(); v4 != nil {
				sysIPs = append(sysIPs, v4.String())
			}
		}
	}

	poisoned := false
	for _, ip := range sysIPs {
		if isSinkholeIP(ip) {
			poisoned = true
			break
		}
	}

	var dohIPs []string
	if dohURL != "" {
		dohIPs = resolveDoH(ctx, domain, dohURL, timeout)
	}

	// Prefer DoH IPs when system DNS returned sinkhole/empty; otherwise merge unique public IPs
	seen := make(map[string]struct{})
	var merged []string
	addList := func(list []string) {
		for _, ip := range list {
			if isSinkholeIP(ip) {
				continue
			}
			if _, ok := seen[ip]; !ok {
				seen[ip] = struct{}{}
				merged = append(merged, ip)
			}
		}
	}

	if poisoned || len(sysIPs) == 0 {
		addList(dohIPs)
	} else {
		addList(sysIPs)
		addList(dohIPs)
	}

	return Result{
		IPs:         merged,
		DnsPoisoned: poisoned,
	}
}

func resolveDoH(ctx context.Context, domain, dohURL string, timeout time.Duration) []string {
	u, err := url.Parse(dohURL)
	if err != nil {
		return nil
	}
	q := u.Query()
	q.Set("name", domain)
	q.Set("type", "A")
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil
	}
	req.Header.Set("Accept", "application/dns-json")

	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()

	var parsed dohResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil
	}

	var ips []string
	for _, ans := range parsed.Answer {
		if ans.Type == 1 && net.ParseIP(ans.Data) != nil {
			ips = append(ips, fmt.Sprintf("%s", ans.Data))
		}
	}
	return ips
}
