package snifilter

import (
	"bufio"
	"io"
	"strings"
)

// multiPartTLDs covers common second-level public suffixes so registrable
// domain matching handles e.g. bbc.co.uk -> bbc.co.uk and www.bbc.co.uk -> bbc.co.uk.
var multiPartTLDs = map[string]bool{
	"co.uk":  true,
	"org.uk": true,
	"ac.uk":  true,
	"gov.uk": true,
	"com.au": true,
	"co.jp":  true,
	"co.kr":  true,
	"com.br": true,
	"com.tr": true,
	"ac.ir":  true,
	"co.ir":  true,
	"gov.ir": true,
	"org.ir": true,
	"sch.ir": true,
}

// RegistrableDomain extracts the registrable (eTLD+1) domain from a hostname.
func RegistrableDomain(host string) string {
	h := strings.ToLower(strings.TrimSpace(host))
	h = strings.TrimSuffix(h, ".")
	parts := strings.Split(h, ".")
	if len(parts) <= 2 {
		return h
	}
	last2 := parts[len(parts)-2] + "." + parts[len(parts)-1]
	if multiPartTLDs[last2] && len(parts) >= 3 {
		return parts[len(parts)-3] + "." + last2
	}
	return last2
}

// Blocklist holds a set of registrable domains to exclude from the SNI database.
type Blocklist struct {
	domains map[string]string // registrable domain -> reason ("iran-blocked" | "ad-tracker")
}

// NewBlocklist creates an empty Blocklist.
func NewBlocklist() *Blocklist {
	return &Blocklist{domains: make(map[string]string)}
}

// LoadReader reads one domain per line (ignoring # comments and blanks) into the blocklist.
func (b *Blocklist) LoadReader(r io.Reader, reason string) int {
	added := 0
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		// Strip inline comments
		if idx := strings.Index(line, "#"); idx >= 0 {
			line = strings.TrimSpace(line[:idx])
		}
		if line == "" {
			continue
		}
		reg := RegistrableDomain(line)
		if _, exists := b.domains[reg]; !exists {
			b.domains[reg] = reason
			added++
		}
	}
	return added
}

// Match returns (reason, true) if host or its registrable domain is in the blocklist.
func (b *Blocklist) Match(host string) (string, bool) {
	h := strings.ToLower(strings.TrimSpace(host))
	if r, ok := b.domains[h]; ok {
		return r, true
	}
	reg := RegistrableDomain(h)
	if r, ok := b.domains[reg]; ok {
		return r, true
	}
	return "", false
}
