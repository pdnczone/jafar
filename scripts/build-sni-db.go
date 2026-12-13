package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type SniEntry struct {
	Domain   string   `json:"domain"`
	Category string   `json:"category"`
	Provider string   `json:"provider"`
	Country  string   `json:"country"` // "IR" or "GLOBAL"
	Tags     []string `json:"tags"`
	Source   string   `json:"source"`
	Issuer   string   `json:"issuer,omitempty"`
}

type SniDatabase struct {
	Schema      int        `json:"schema"`
	GeneratedAt string     `json:"generatedAt"`
	Sources     []string   `json:"sources"`
	Checked     int        `json:"checked"`
	Kept        int        `json:"kept"`
	Entries     []SniEntry `json:"entries"`
}

type candidate struct {
	domain   string
	category string
	provider string
	country  string
	tags     []string
	source   string
}

func curatedCandidates() []candidate {
	out := []candidate{}
	add := func(cat, prov, country, src string, tags []string, domains ...string) {
		for _, d := range domains {
			d = strings.ToLower(strings.TrimSpace(d))
			if d != "" {
				out = append(out, candidate{domain: d, category: cat, provider: prov, country: country, tags: tags, source: src})
			}
		}
	}

	// Foreign Cloud, CDN & Infrastructure
	add("cloud", "Global Cloud", "GLOBAL", "curated-reality", []string{"foreign", "cloud"},
		"www.hetzner.com", "console.hetzner.cloud", "docs.hetzner.com", "www.digitalocean.com", "docs.digitalocean.com",
		"www.vultr.com", "www.linode.com", "www.ovhcloud.com", "www.scaleway.com", "aws.amazon.com", "docs.aws.amazon.com",
		"cloud.google.com", "firebase.google.com", "azure.microsoft.com", "www.oracle.com", "www.ibm.com",
		"www.cloudflare.com", "developers.cloudflare.com", "www.fastly.com", "www.akamai.com", "vercel.com",
		"www.netlify.com", "supabase.com", "render.com", "fly.io", "railway.app", "www.heroku.com",
		"www.hashicorp.com", "www.terraform.io", "www.docker.com", "hub.docker.com", "kubernetes.io",
		"tailscale.com", "www.datadoghq.com", "grafana.com", "sentry.io", "www.elastic.co", "www.mongodb.com",
		"redis.io", "www.postgresql.org", "nginx.org", "caddyserver.com", "traefik.io", "www.envoyproxy.io",
		"cilium.io", "helm.sh", "prometheus.io", "www.cncf.io", "www.linuxfoundation.org",
	)

	// Foreign Software, OS Updates & Dev Tools
	add("software", "Software & Updates", "GLOBAL", "curated-reality", []string{"foreign", "software"},
		"swcdn.apple.com", "www.apple.com", "developer.apple.com", "support.apple.com", "apps.apple.com", "www.icloud.com",
		"www.microsoft.com", "learn.microsoft.com", "code.visualstudio.com", "github.com", "docs.github.com",
		"about.gitlab.com", "www.npmjs.com", "pypi.org", "crates.io", "pkg.go.dev", "go.dev", "www.rust-lang.org",
		"www.python.org", "nodejs.org", "www.typescriptlang.org", "react.dev", "vuejs.org", "svelte.dev",
		"tailwindcss.com", "vite.dev", "www.mozilla.org", "developer.mozilla.org", "addons.mozilla.org",
		"ubuntu.com", "www.debian.org", "fedoraproject.org", "archlinux.org", "www.kernel.org", "www.jetbrains.com",
		"www.adobe.com", "www.figma.com", "www.notion.so", "slack.com", "zoom.us", "www.atlassian.com",
		"linear.app", "www.postman.com", "www.nvidia.com", "www.amd.com", "www.intel.com", "www.samsung.com",
		"www.sony.com", "www.dell.com", "www.hp.com", "www.lenovo.com", "www.asus.com", "www.cisco.com",
		"www.logitech.com", "www.canon.com", "www.nikon.com", "www.siemens.com", "www.bosch.com",
		"www.dropbox.com", "www.box.com", "wetransfer.com", "1password.com", "bitwarden.com", "proton.me",
		"signal.org", "www.whatsapp.com", "telegram.org", "discord.com", "www.spotify.com", "soundcloud.com",
		"bandcamp.com", "vimeo.com", "www.twitch.tv", "www.behance.net", "dribbble.com", "unsplash.com",
		"www.pexels.com", "www.canva.com", "www.blender.org", "www.gimp.org", "www.videolan.org",
		"dl.google.com", "fonts.googleapis.com", "play.google.com", "www.android.com", "www.chromium.org", "web.dev",
	)

	// Foreign Gaming, Media, News, E-commerce, Finance, Education
	add("gaming", "Gaming", "GLOBAL", "curated-reality", []string{"foreign", "gaming"},
		"store.steampowered.com", "www.epicgames.com", "www.ea.com", "www.ubisoft.com", "www.riotgames.com",
		"www.blizzard.com", "www.nintendo.com", "www.playstation.com", "www.xbox.com", "www.roblox.com",
		"www.minecraft.net", "www.ign.com", "www.gamespot.com", "www.pcgamer.com", "itch.io", "www.gog.com",
	)
	add("news", "Global News & Media", "GLOBAL", "curated-reality", []string{"foreign", "news"},
		"www.bbc.com", "www.bbc.co.uk", "www.reuters.com", "www.theguardian.com", "www.nytimes.com",
		"www.washingtonpost.com", "www.economist.com", "www.bloomberg.com", "www.forbes.com", "www.cnn.com",
		"www.aljazeera.com", "www.dw.com", "www.france24.com", "apnews.com", "www.npr.org",
		"www.wikipedia.org", "en.wikipedia.org", "fa.wikipedia.org", "medium.com", "substack.com",
		"www.imdb.com", "www.rottentomatoes.com", "www.theverge.com", "techcrunch.com", "arstechnica.com",
		"www.wired.com", "news.ycombinator.com", "www.reddit.com", "www.quora.com", "www.pinterest.com",
	)
	add("ecommerce", "Global E-Commerce", "GLOBAL", "curated-reality", []string{"foreign", "ecommerce"},
		"www.amazon.com", "www.ebay.com", "www.etsy.com", "www.shopify.com", "www.ikea.com", "www.nike.com",
		"www.adidas.com", "www.zara.com", "www.hm.com", "www.booking.com", "www.airbnb.com", "www.expedia.com",
		"www.tripadvisor.com", "www.walmart.com", "www.target.com", "www.bestbuy.com", "www.newegg.com",
		"www.aliexpress.com", "www.stripe.com", "www.paypal.com", "wise.com", "www.visa.com", "www.mastercard.com",
	)
	add("education", "Education & Research", "GLOBAL", "curated-reality", []string{"foreign", "education"},
		"www.mit.edu", "www.stanford.edu", "www.harvard.edu", "www.ox.ac.uk", "www.cam.ac.uk", "ethz.ch",
		"home.cern", "arxiv.org", "www.ieee.org", "www.acm.org", "www.coursera.org", "www.khanacademy.org",
		"www.edx.org", "www.udemy.com", "www.duolingo.com", "www.w3.org", "www.ietf.org", "www.rfc-editor.org",
		"www.nature.com", "www.sciencedirect.com", "scholar.google.com", "www.researchgate.net", "orcid.org",
	)

	// Iranian Services, E-Commerce, News, Cloud, Education, Banking/Gov
	add("iranian", "Iranian E-Commerce & Services", "IR", "iranian-top-sites", []string{"iran", "iranian-service"},
		"www.digikala.com", "digikala.com", "www.aparat.com", "aparat.com", "divar.ir", "snapp.ir", "tapsi.ir",
		"torob.com", "basalam.com", "cafebazaar.ir", "myket.ir", "www.filimo.com", "www.namava.ir",
		"telewebion.com", "www.varzesh3.com", "www.zoomit.ir", "digiato.com", "fararu.com", "www.isna.ir",
		"www.irna.ir", "www.mehrnews.com", "www.tasnimnews.com", "www.khabaronline.ir", "www.asriran.com",
		"www.tabnak.ir", "www.entekhab.ir", "www.eghtesadnews.com", "donya-e-eqtesad.com",
		"irancell.ir", "mci.ir", "rightel.ir", "www.shatel.ir", "www.asiatech.ir", "www.arvancloud.ir",
		"www.arvancloud.com", "parspack.com", "www.iranhost.com", "www.iranserver.com", "liara.ir",
		"www.zarinpal.com", "zibal.ir", "nobitex.ir", "wallex.ir", "bitpin.ir", "ramzinex.com",
		"www.alibaba.ir", "mrbilit.com", "flightio.com", "www.jabama.com", "www.jajiga.com",
		"snappfood.ir", "okala.com", "www.sheypoor.com", "bama.ir", "kilid.com", "jobinja.ir", "jobvision.ir",
		"quera.org", "maktabkhooneh.org", "faradars.org", "virgool.io", "fidibo.com", "taaghche.com",
		"neshan.org", "balad.ir", "rubika.ir", "eitaa.com", "bale.ai", "splus.ir", "yektanet.com",
		"tapsell.ir", "emalls.ir", "www.technolife.ir", "www.lioncomputer.com", "www.banimode.com",
		"www.khanoumi.com", "soft98.ir", "www.time.ir", "www.tgju.org", "kavenegar.com", "ponisha.ir",
		"takhfifan.com", "www.paziresh24.com", "doctoreto.com", "zoomg.ir", "vigiato.net", "chetor.com",
		"www.tarafdari.com", "football360.ir",
	)
	add("education", "Iranian Universities", "IR", "iranian-top-sites", []string{"iran", "education"},
		"ut.ac.ir", "www.sharif.edu", "aut.ac.ir", "www.iust.ac.ir", "tums.ac.ir", "sbu.ac.ir", "um.ac.ir", "shirazu.ac.ir", "iut.ac.ir",
	)
	add("finance", "Iranian Banking & Gov", "IR", "iranian-top-sites", []string{"iran", "bank-gov"},
		"bmi.ir", "www.bankmellat.ir", "www.bsi.ir", "www.tejaratbank.ir", "www.bpi.ir", "blu.bank", "post.ir",
	)

	return out
}

func fetchTrancoCandidates(limit int) []candidate {
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Get("https://tranco-list.eu/top-1m.csv.zip")
	if err != nil || resp.StatusCode != 200 {
		if resp != nil {
			_ = resp.Body.Close()
		}
		return nil
	}
	defer resp.Body.Close()
	zipBytes, err := io.ReadAll(io.LimitReader(resp.Body, 40<<20))
	if err != nil {
		return nil
	}
	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil || len(zr.File) == 0 {
		return nil
	}
	rc, err := zr.File[0].Open()
	if err != nil {
		return nil
	}
	defer rc.Close()

	var out []candidate
	sc := bufio.NewScanner(rc)
	for sc.Scan() && len(out) < limit {
		line := strings.TrimSpace(sc.Text())
		parts := strings.SplitN(line, ",", 2)
		if len(parts) != 2 {
			continue
		}
		dom := strings.ToLower(strings.TrimSpace(parts[1]))
		if !strings.Contains(dom, ".") || strings.ContainsAny(dom, " /:@") {
			continue
		}
		cat := "tech"
		country := "GLOBAL"
		tags := []string{"foreign", "top-sites"}
		if strings.HasSuffix(dom, ".ir") {
			cat = "iranian"
			country = "IR"
			tags = []string{"iran", "iranian-service"}
		} else if strings.HasSuffix(dom, ".edu") || strings.HasSuffix(dom, ".ac.uk") {
			cat = "education"
		} else if strings.HasSuffix(dom, ".gov") {
			cat = "finance"
		}
		out = append(out, candidate{
			domain:   dom,
			category: cat,
			provider: "Tranco Top Sites",
			country:  country,
			tags:     tags,
			source:   "tranco-top-1m",
		})
	}
	return out
}

var sharedHTTPClient = &http.Client{
	Timeout: 5 * time.Second,
	Transport: &http.Transport{
		DisableKeepAlives: true,
		MaxIdleConns:      0,
	},
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func checkDomain(c candidate) (SniEntry, bool) {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	tlsCfg := &tls.Config{
		ServerName:       c.domain,
		MinVersion:       tls.VersionTLS13,
		NextProtos:       []string{"h2", "http/1.1"},
		CurvePreferences: []tls.CurveID{tls.X25519},
	}
	conn, err := tls.DialWithDialer(dialer, "tcp", net.JoinHostPort(c.domain, "443"), tlsCfg)
	if err != nil {
		return SniEntry{}, false
	}
	st := conn.ConnectionState()
	_ = conn.Close()

	if st.Version != tls.VersionTLS13 {
		return SniEntry{}, false
	}
	if st.NegotiatedProtocol != "h2" {
		return SniEntry{}, false
	}
	if len(st.PeerCertificates) == 0 {
		return SniEntry{}, false
	}
	if err := st.PeerCertificates[0].VerifyHostname(c.domain); err != nil {
		return SniEntry{}, false
	}

	// Quick HTTP HEAD check to ensure no cross-domain redirect
	req, _ := http.NewRequest(http.MethodHead, "https://"+c.domain+"/", nil)
	req.Header.Set("User-Agent", "Mozilla/5.0")
	resp, err := sharedHTTPClient.Do(req)
	if err == nil {
		_ = resp.Body.Close()
		if resp.StatusCode >= 300 && resp.StatusCode < 400 {
			loc := resp.Header.Get("Location")
			if strings.HasPrefix(loc, "http://") || strings.HasPrefix(loc, "https://") {
				// Allow same registrable domain (e.g. example.com -> www.example.com), drop cross-domain
				locHost := strings.TrimPrefix(strings.TrimPrefix(loc, "https://"), "http://")
				locHost = strings.ToLower(strings.SplitN(locHost, "/", 2)[0])
				baseA := strings.TrimPrefix(c.domain, "www.")
				baseB := strings.TrimPrefix(locHost, "www.")
				if baseA != baseB && !strings.HasSuffix(baseB, "."+baseA) && !strings.HasSuffix(baseA, "."+baseB) {
					return SniEntry{}, false
				}
			}
		}
	}

	issuer := st.PeerCertificates[0].Issuer.CommonName
	return SniEntry{
		Domain:   c.domain,
		Category: c.category,
		Provider: c.provider,
		Country:  c.country,
		Tags:     c.tags,
		Source:   c.source,
		Issuer:   issuer,
	}, true
}

var multiPartTLDs = map[string]bool{
	"co.uk": true, "org.uk": true, "ac.uk": true, "gov.uk": true,
	"com.au": true, "co.jp": true, "co.kr": true, "com.br": true,
	"com.tr": true, "ac.ir": true, "co.ir": true, "gov.ir": true,
	"org.ir": true, "sch.ir": true,
}

func registrableDomain(host string) string {
	h := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(host), "."))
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

func loadBlocklistFile(path string, into map[string]string, reason string) int {
	f, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer f.Close()
	added := 0
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if idx := strings.Index(line, "#"); idx >= 0 {
			line = strings.TrimSpace(line[:idx])
		}
		if line == "" {
			continue
		}
		reg := registrableDomain(line)
		if _, exists := into[reg]; !exists {
			into[reg] = reason
			added++
		}
	}
	return added
}

func fetchPeterLoweTrackers(into map[string]string) int {
	client := &http.Client{Timeout: 12 * time.Second}
	resp, err := client.Get("https://pgl.yoyo.org/adservers/serverlist.php?hostformat=nohtml&showintro=0&mimetype=plaintext")
	if err != nil || resp.StatusCode != 200 {
		return 0
	}
	defer resp.Body.Close()
	added := 0
	sc := bufio.NewScanner(resp.Body)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		reg := registrableDomain(line)
		if _, exists := into[reg]; !exists {
			into[reg] = "ad-tracker"
			added++
		}
	}
	return added
}

func main() {
	blocklist := map[string]string{}
	nIran := loadBlocklistFile(filepath.Join("scripts", "iran-blocked.txt"), blocklist, "iran-blocked")
	nTrackLocal := loadBlocklistFile(filepath.Join("scripts", "ad-trackers.txt"), blocklist, "ad-tracker")
	nTrackRemote := fetchPeterLoweTrackers(blocklist)
	fmt.Printf("Loaded blocklists: iran-blocked=%d, ad-trackers-local=%d, peter-lowe=%d (total unique=%d)\n",
		nIran, nTrackLocal, nTrackRemote, len(blocklist))

	seen := map[string]bool{}
	var all []candidate
	droppedIran := 0
	droppedTracker := 0
	var droppedSamples []string
	addUnique := func(list []candidate) {
		for _, c := range list {
			if seen[c.domain] {
				continue
			}
			seen[c.domain] = true
			reg := registrableDomain(c.domain)
			if reason, blocked := blocklist[reg]; blocked {
				if reason == "iran-blocked" {
					droppedIran++
				} else {
					droppedTracker++
				}
				if len(droppedSamples) < 40 {
					droppedSamples = append(droppedSamples, c.domain+" ("+reason+")")
				}
				continue
			}
			all = append(all, c)
		}
	}

	addUnique(curatedCandidates())
	tranco := fetchTrancoCandidates(5500)
	// Prefer www.<dom> for bare Tranco consumer domains first, skip obvious DNS/infra roots
	for _, c := range tranco {
		if strings.Contains(c.domain, "servers.net") || strings.Contains(c.domain, "dns") || strings.Contains(c.domain, "arpa") || strings.Contains(c.domain, "cdn") || strings.Contains(c.domain, "edge") {
			continue
		}
		if !strings.HasPrefix(c.domain, "www.") && strings.Count(c.domain, ".") == 1 {
			w := c
			w.domain = "www." + c.domain
			addUnique([]candidate{w})
		}
		addUnique([]candidate{c})
	}

	fmt.Printf("Filtered out: %d iran-blocked, %d ad-tracker. Checking %d clean candidate domains (TLS 1.3 + X25519 + h2 + valid cert + no cross-domain redirect)...\n",
		droppedIran, droppedTracker, len(all))
	var checked int64
	var mu sync.Mutex
	var kept []SniEntry
	keptBase := map[string]bool{}
	const targetKept = 600

	jobs := make(chan candidate, len(all))
	for _, c := range all {
		jobs <- c
	}
	close(jobs)

	var wg sync.WaitGroup
	workers := 40
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for c := range jobs {
				mu.Lock()
				done := len(kept) >= targetKept && c.source == "tranco-top-1m"
				base := strings.TrimPrefix(c.domain, "www.")
				alreadyBase := c.source == "tranco-top-1m" && keptBase[base]
				mu.Unlock()
				if done || alreadyBase {
					continue
				}
				if entry, ok := checkDomain(c); ok {
					mu.Lock()
					if !(c.source == "tranco-top-1m" && keptBase[base]) {
						kept = append(kept, entry)
						keptBase[base] = true
					}
					mu.Unlock()
				}
				n := atomic.AddInt64(&checked, 1)
				if n%200 == 0 {
					mu.Lock()
					k := len(kept)
					mu.Unlock()
					fmt.Printf("  progress: %d checked, %d kept\n", n, k)
				}
			}
		}()
	}
	wg.Wait()

	sort.Slice(kept, func(i, j int) bool {
		if kept[i].Country != kept[j].Country {
			return kept[i].Country < kept[j].Country
		}
		return kept[i].Domain < kept[j].Domain
	})

	db := SniDatabase{
		Schema:      1,
		GeneratedAt: time.Now().UTC().Format(time.RFC3339),
		Sources: []string{
			"Curated REALITY targets (Cloud/CDN, Software/Updates, Gaming, News, E-Commerce, Education)",
			"Iranian Top Services, Universities & Banking/Gov",
			"Tranco Top-Sites List (https://tranco-list.eu/)",
		},
		Checked: len(all),
		Kept:    len(kept),
		Entries: kept,
	}

	outPath := filepath.Join("src-tauri", "resources", "sni-db.json")
	_ = os.MkdirAll(filepath.Dir(outPath), 0755)
	b, _ := json.MarshalIndent(db, "", "  ")
	if err := os.WriteFile(outPath, b, 0644); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	sum := sha256.Sum256(b)
	shaHex := hex.EncodeToString(sum[:])
	_ = os.WriteFile(filepath.Join("src-tauri", "resources", "sni-db.sha256"), []byte(shaHex+"  sni-db.json\n"), 0644)

	byCat := map[string]int{}
	byCountry := map[string]int{}
	for _, e := range kept {
		byCat[e.Category]++
		byCountry[e.Country]++
	}
	fmt.Printf("\n=== SNI Database Build Report ===\n")
	fmt.Printf("Checked: %d | Kept: %d | SHA-256: %s\n", len(all), len(kept), shaHex)
	fmt.Printf("By country: %v\n", byCountry)
	fmt.Printf("By category: %v\n", byCat)
}
