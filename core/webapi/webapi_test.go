package webapi

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"testing"
	"time"
)

func repoFile(t *testing.T, rel string) string {
	t.Helper()
	p := filepath.Join("..", "..", rel)
	if _, err := os.Stat(p); err != nil {
		t.Fatalf("missing %s: %v", rel, err)
	}
	return p
}

func newTestApp(t *testing.T) *App {
	t.Helper()
	a, err := New(Options{DataDir: t.TempDir(), SniDBPath: repoFile(t, "src-tauri/resources/sni-db.json")})
	if err != nil {
		t.Fatal(err)
	}
	return a
}

// Every call the web UI makes must have a handler (the bug that left the
// Linux server panel unable to do anything in 1.0.0).
func TestWebClientRouteParity(t *testing.T) {
	src, err := os.ReadFile(repoFile(t, "src/lib/client/httpClient.ts"))
	if err != nil {
		t.Fatal(err)
	}
	api, err := os.ReadFile(repoFile(t, "src/lib/api.ts"))
	if err != nil {
		t.Fatal(err)
	}
	// req<T>("/path" or `/path/${...}`, { method: "X" })
	re := regexp.MustCompile("req<[^>]*>\\(\\s*[\"`]([^\"`]+)[\"`](?:,\\s*\\{\\s*method:\\s*\"([A-Z]+)\")?")
	sse := regexp.MustCompile("subscribeSse<[^>]*>\\(\\s*\"([^\"]+)\"")
	webFetch := regexp.MustCompile(`fetch\("api/v1(/[^"]+)",\s*\{\s*method:\s*"([A-Z]+)"`)
	both := string(src) + string(api)
	type call struct{ method, path string }
	var calls []call
	norm := regexp.MustCompile(`\$\{[^}]+\}`)
	for _, m := range re.FindAllStringSubmatch(both, -1) {
		if m[1] == "${BASE}${path}" || strings.Contains(m[1], "BASE") {
			continue
		}
		method := m[2]
		if method == "" {
			method = "GET"
		}
		calls = append(calls, call{method, norm.ReplaceAllString(m[1], "x")})
	}
	for _, m := range sse.FindAllStringSubmatch(string(src), -1) {
		calls = append(calls, call{"GET", m[1]})
	}
	for _, m := range webFetch.FindAllStringSubmatch(string(api), -1) {
		calls = append(calls, call{m[2], m[1]})
	}
	if len(calls) < 25 {
		t.Fatalf("parsed only %d client calls; parser out of date?", len(calls))
	}
	a := newTestApp(t)
	h := a.Handler()
	for _, c := range calls {
		if strings.HasPrefix(c.path, "/events/") {
			continue // streaming; covered by TestScanPipeline
		}
		body := "{}"
		if c.path == "/snis/update-db" {
			continue // network
		}
		req := httptest.NewRequest(c.method, c.path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code == http.StatusNotFound && !strings.Contains(rec.Body.String(), "error") || rec.Code == http.StatusMethodNotAllowed {
			t.Errorf("%s %s has no handler (HTTP %d)", c.method, c.path, rec.Code)
		}
	}
	// And Routes lists them all.
	have := map[string]bool{}
	for _, r := range Routes {
		have[regexp.MustCompile(`\{[^}]+\}`).ReplaceAllString(r, "x")] = true
	}
	for _, c := range calls {
		if !have[c.method+" "+c.path] {
			t.Errorf("Routes is missing %s %s", c.method, c.path)
		}
	}
}

func TestStoreSeedsSniDBAndCRUD(t *testing.T) {
	a := newTestApp(t)
	snis := a.Store.ListSnis()
	if len(snis) < 500 {
		t.Fatalf("expected the bundled SNI database to be seeded, got %d", len(snis))
	}
	if _, err := a.Store.AddSni(SniInput{Domain: snis[0].Domain}); err == nil {
		t.Fatal("duplicate domain accepted")
	}
	rec, err := a.Store.AddSni(SniInput{Domain: "https://Example.ORG/path", Category: "test", Provider: "t"})
	if err != nil || rec.Domain != "example.org" {
		t.Fatalf("add: %v %+v", err, rec)
	}
	fav := true
	if err := a.Store.SetSniFlags(rec.ID, &fav, nil); err != nil {
		t.Fatal(err)
	}
	if got := a.Store.ListSnis()[0]; got.ID != rec.ID {
		t.Fatalf("favourites must sort first, got %s", got.Domain)
	}
	n, _ := a.Store.BulkImportSnis([]SniInput{{Domain: "a.example.net"}, {Domain: "nodot"}, {Domain: "example.org"}})
	if n != 1 {
		t.Fatalf("bulk import added %d, want 1", n)
	}

	// Reopening keeps user changes and does not re-add deleted seeds.
	dir := a.Store.dir
	_ = a.Store.DeleteSni(snis[1].ID)
	st2, err := OpenStore(dir, repoFile(t, "src-tauri/resources/sni-db.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range st2.ListSnis() {
		if r.Domain == snis[1].Domain {
			t.Fatal("deleted seed SNI came back after restart")
		}
	}
}

func TestServerSecretsStayPrivate(t *testing.T) {
	a := newTestApp(t)
	sec := "hunter2!"
	sv, err := a.Store.SaveServer(ServerInput{Name: "ir", Role: "iran", Host: "203.0.113.5", Port: 22, Username: "root", AuthType: "password", Secret: &sec})
	if err != nil {
		t.Fatal(err)
	}
	if !sv.HasSecret {
		t.Fatal("hasSecret should be true")
	}
	b, _ := json.Marshal(a.Store.ListServers())
	if strings.Contains(string(b), sec) {
		t.Fatal("secret leaked in server list")
	}
	info, err := os.Stat(filepath.Join(a.Store.dir, "secrets.json"))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("secrets.json must be 0600: %v %v", err, info)
	}
	// Editing without a new secret keeps the old one.
	id := sv.ID
	if _, err := a.Store.SaveServer(ServerInput{ID: &id, Name: "ir2", Role: "iran", Host: "203.0.113.5", Port: 22, Username: "root", AuthType: "password"}); err != nil {
		t.Fatal(err)
	}
	if s, _ := a.Store.ServerSecrets(id); s != sec {
		t.Fatal("secret lost on edit")
	}
	_ = a.Store.DeleteServer(id)
	if s, _ := a.Store.ServerSecrets(id); s != "" {
		t.Fatal("secret kept after delete")
	}
}

// fakeProbe writes a script that behaves like `sni-probe scan`: it reads
// the job from stdin and prints one result line per domain.
func fakeProbe(t *testing.T) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell script probe")
	}
	p := filepath.Join(t.TempDir(), "probe")
	script := `#!/bin/sh
job=$(cat)
i=0
for d in $(printf '%s' "$job" | tr ',' '\n' | sed -n 's/.*"\([a-z0-9.-]*\.[a-z]*\)".*/\1/p' | grep -v '^https' | grep -v cloudflare-dns); do
  i=$((i+1))
  printf '{"type":"result","domain":"%s","completed":%d,"total":3,"result":{"domain":"%s","vantage":"local","resolvedIps":["1.1.1.1"],"tlsVersion":"TLS 1.3","certValid":true,"dpiStatus":"ok","eligible":true,"score":%d}}\n' "$d" "$i" "$d" $((90-i))
done
`
	if err := os.WriteFile(p, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestScanPipelineWithLocalProbe(t *testing.T) {
	a := newTestApp(t)
	a.LocalBin = fakeProbe(t)
	events, unsub := a.scanEvents.subscribe()
	defer unsub()

	domains := []string{"www.microsoft.com", "learn.microsoft.com", "www.apple.com"}
	var picked []string
	for _, s := range a.Store.ListSnis() {
		for _, d := range domains {
			if s.Domain == d {
				picked = append(picked, d)
			}
		}
	}
	if len(picked) == 0 {
		// Fall back to any three seeded domains.
		for _, s := range a.Store.ListSnis()[:3] {
			picked = append(picked, s.Domain)
		}
	}
	id, err := a.StartScan(ScanStartInput{TargetMode: "selected", Domains: picked, IncludeLocal: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.StartScan(ScanStartInput{TargetMode: "all", IncludeLocal: true}); err == nil {
		t.Fatal("a second concurrent scan must be refused")
	}
	var results int
	deadline := time.After(20 * time.Second)
loop:
	for {
		select {
		case ev := <-events:
			if ev.EventType == "result" {
				results++
			}
			if ev.EventType == "done" {
				if ev.Stage == nil || *ev.Stage != "completed" {
					t.Fatalf("scan did not complete: %+v %v", ev, deref(ev.Message))
				}
				break loop
			}
		case <-deadline:
			t.Fatal("scan timed out")
		}
	}
	if results != len(picked) {
		t.Fatalf("got %d result events, want %d", results, len(picked))
	}
	stored := a.Store.ScanResults(id)
	if len(stored) != len(picked) || stored[0].SniID == nil {
		t.Fatalf("stored results wrong: %+v", stored)
	}
	if !sort.SliceIsSorted(stored, func(i, j int) bool { return stored[i].Score > stored[j].Score }) {
		t.Fatal("results must be sorted by score")
	}
	scans := a.Store.ListScans()
	if scans[0].Status != "completed" || scans[0].ID != id {
		t.Fatalf("scan record: %+v", scans[0])
	}
	if a.ScanRunning() {
		t.Fatal("scan lock not released")
	}
}

func TestScanRefusedWithoutVantage(t *testing.T) {
	a := newTestApp(t)
	if _, err := a.StartScan(ScanStartInput{TargetMode: "all", IncludeLocal: false}); err == nil {
		t.Fatal("scan without any vantage must be refused")
	}
	if a.ScanRunning() {
		t.Fatal("lock leaked after refusal")
	}
}

func TestLocallyBlockedAndHistory(t *testing.T) {
	a := newTestApp(t)
	run, _ := a.Store.CreateScan(nil, nil, true, 2, "{}")
	zero := 0.0
	_ = a.Store.InsertResult(ScanResult{ID: newID(), ScanID: run.ID, Domain: "blocked.example", Vantage: "iran_vps", DpiStatus: strp("rst"), CreatedAt: "2026-01-01T00:00:00Z"})
	_ = a.Store.InsertResult(ScanResult{ID: newID(), ScanID: run.ID, Domain: "ok.example", Vantage: "iran_vps", Eligible: true, Score: 80, CreatedAt: "2026-01-01T00:00:00Z"})
	_ = a.Store.InsertResult(ScanResult{ID: newID(), ScanID: run.ID, Domain: "recovered.example", Vantage: "iran_vps", RealitySuccessRate: &zero, CreatedAt: "2026-01-01T00:00:00Z"})
	later, _ := a.Store.CreateScan(nil, nil, true, 1, "{}")
	_ = a.Store.InsertResult(ScanResult{ID: newID(), ScanID: later.ID, Domain: "recovered.example", Vantage: "iran_vps", Eligible: true, CreatedAt: "2026-01-02T00:00:00Z"})
	b := a.Store.LocallyBlocked()
	if !b["blocked.example"] || b["ok.example"] || b["recovered.example"] {
		t.Fatalf("locally blocked wrong: %v", b)
	}
	if v, ok := a.Store.HistoricalStability("recovered.example"); !ok || v != 50 {
		t.Fatalf("stability = %v %v, want 50", v, ok)
	}
	if h := a.Store.DomainHistory("ok.example"); len(h) != 1 || h[0].Score != 80 {
		t.Fatalf("history: %+v", h)
	}
	// History survives a restart.
	st2, err := OpenStore(a.Store.dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if !st2.LocallyBlocked()["blocked.example"] {
		t.Fatal("history not reloaded from disk")
	}
}

func TestInterruptedScanMarkedFailed(t *testing.T) {
	a := newTestApp(t)
	run, _ := a.Store.CreateScan(nil, nil, true, 1, "{}")
	st2, err := OpenStore(a.Store.dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := st2.ListScans()[0]; got.ID != run.ID || got.Status != "failed" {
		t.Fatalf("interrupted scan: %+v", got)
	}
}

func TestSSEStream(t *testing.T) {
	a := newTestApp(t)
	srv := httptest.NewServer(a.Handler())
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/events/scan", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if ct := resp.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("content-type %q", ct)
	}
	go func() {
		time.Sleep(200 * time.Millisecond)
		a.emitScan(UiScanEvent{ScanID: "s1", EventType: "status"})
	}()
	sc := bufio.NewScanner(resp.Body)
	for sc.Scan() {
		if strings.HasPrefix(sc.Text(), "data: ") {
			var ev UiScanEvent
			if err := json.Unmarshal([]byte(strings.TrimPrefix(sc.Text(), "data: ")), &ev); err != nil || ev.ScanID != "s1" {
				t.Fatalf("bad event %q", sc.Text())
			}
			return
		}
	}
	t.Fatal("no event received")
}

// The UI indexes lists directly (scans[0]); empty lists must be [] not null.
func TestEmptyListsAreArrays(t *testing.T) {
	a, err := New(Options{DataDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	h := a.Handler()
	for _, p := range []string{"/servers", "/snis", "/scans", "/scans/none/results", "/history/x.example"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", p, nil))
		if got := strings.TrimSpace(rec.Body.String()); got != "[]" {
			t.Errorf("GET %s = %s, want []", p, got)
		}
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/dashboard", nil))
	if !strings.Contains(rec.Body.String(), `"topResults":[]`) {
		t.Errorf("dashboard topResults must be []: %s", rec.Body.String())
	}
}

func TestSettingsValidation(t *testing.T) {
	a := newTestApp(t)
	s := a.Store.Settings()
	if s.Workers != 12 || s.Weights.RealitySuccess != 35 {
		t.Fatalf("defaults wrong: %+v", s)
	}
	s.Workers = 0
	if err := a.Store.SaveSettings(s); err == nil {
		t.Fatal("workers=0 accepted")
	}
}
