package snifilter

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRegistrableDomain(t *testing.T) {
	cases := map[string]string{
		"www.facebook.com":       "facebook.com",
		"m.facebook.com":         "facebook.com",
		"www.bbc.co.uk":          "bbc.co.uk",
		"sub.a.bbc.co.uk":        "bbc.co.uk",
		"swcdn.apple.com":        "apple.com",
		"www.sharif.ac.ir":       "sharif.ac.ir",
		"3lift.com":              "3lift.com",
		"tlx.3lift.com":          "3lift.com",
		"ads.rubiconproject.com": "rubiconproject.com",
	}
	for in, want := range cases {
		if got := RegistrableDomain(in); got != want {
			t.Errorf("RegistrableDomain(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestBlocklistMatchesSubdomainsAndLists(t *testing.T) {
	bl := NewBlocklist()
	f1, err := os.Open(filepath.Join("..", "..", "scripts", "iran-blocked.txt"))
	if err != nil {
		t.Fatalf("open iran-blocked.txt: %v", err)
	}
	defer f1.Close()
	if n := bl.LoadReader(f1, "iran-blocked"); n < 50 {
		t.Fatalf("expected >=50 iran-blocked entries, got %d", n)
	}

	f2, err := os.Open(filepath.Join("..", "..", "scripts", "ad-trackers.txt"))
	if err != nil {
		t.Fatalf("open ad-trackers.txt: %v", err)
	}
	defer f2.Close()
	if n := bl.LoadReader(f2, "ad-tracker"); n < 50 {
		t.Fatalf("expected >=50 ad-tracker entries, got %d", n)
	}

	mustDrop := []string{
		"facebook.com", "www.facebook.com", "instagram.com", "youtube.com", "telegram.org",
		"www.whatsapp.com", "www.twitter.com", "bsky.app", "signal.org", "www.reddit.com",
		"medium.com", "www.netflix.com", "www.spotify.com", "www.tiktok.com", "www.bbc.co.uk",
		"www.aljazeera.com", "www.nytimes.com", "discord.com", "linkedin.com",
		"3lift.com", "tlx.3lift.com", "rubiconproject.com", "adsafeprotected.com",
	}
	for _, d := range mustDrop {
		if _, ok := bl.Match(d); !ok {
			t.Errorf("expected %q to be dropped by blocklist", d)
		}
	}

	mustKeep := []string{
		"www.hetzner.com", "swcdn.apple.com", "www.microsoft.com", "www.samsung.com",
		"www.digikala.com", "www.debian.org", "www.mozilla.org",
	}
	for _, d := range mustKeep {
		if reason, ok := bl.Match(d); ok {
			t.Errorf("expected %q to be kept, but dropped (%s)", d, reason)
		}
	}

	// Verify inline comments and blank lines are ignored
	bl2 := NewBlocklist()
	bl2.LoadReader(strings.NewReader("# comment\n\nexample.org # inline\n"), "test")
	if _, ok := bl2.Match("sub.example.org"); !ok {
		t.Fatal("expected sub.example.org to match")
	}
}

func TestSniDbHasZeroBlockedAndAtLeast500Entries(t *testing.T) {
	bl := NewBlocklist()
	for _, pair := range [][2]string{
		{"iran-blocked.txt", "iran-blocked"},
		{"ad-trackers.txt", "ad-tracker"},
	} {
		f, err := os.Open(filepath.Join("..", "..", "scripts", pair[0]))
		if err != nil {
			t.Fatalf("open %s: %v", pair[0], err)
		}
		bl.LoadReader(f, pair[1])
		f.Close()
	}

	raw, err := os.ReadFile(filepath.Join("..", "..", "src-tauri", "resources", "sni-db.json"))
	if err != nil {
		t.Fatalf("read sni-db.json: %v", err)
	}
	var db struct {
		Entries []struct {
			Domain string `json:"domain"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(raw, &db); err != nil {
		t.Fatalf("unmarshal sni-db.json: %v", err)
	}
	if len(db.Entries) < 500 {
		t.Fatalf("expected >= 500 SNI entries, got %d", len(db.Entries))
	}
	for _, e := range db.Entries {
		if reason, blocked := bl.Match(e.Domain); blocked {
			t.Errorf("sni-db.json contains blocked domain %q (%s)", e.Domain, reason)
		}
	}
}
