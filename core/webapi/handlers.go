package webapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// ---- event hub (Server-Sent Events) ----

type hub[T any] struct {
	mu   sync.Mutex
	subs map[chan T]struct{}
}

func newHub[T any]() *hub[T] { return &hub[T]{subs: map[chan T]struct{}{}} }

func (h *hub[T]) subscribe() (chan T, func()) {
	ch := make(chan T, 256)
	h.mu.Lock()
	h.subs[ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs, ch)
		h.mu.Unlock()
	}
}

func (h *hub[T]) publish(v T) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs {
		select {
		case ch <- v:
		default: // a stalled browser must not block the scan
		}
	}
}

func serveSSE[T any](w http.ResponseWriter, r *http.Request, h *hub[T]) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	ch, unsub := h.subscribe()
	defer unsub()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	_, _ = io.WriteString(w, ": connected\n\n")
	fl.Flush()
	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			_, _ = io.WriteString(w, ": ping\n\n")
			fl.Flush()
		case ev := <-ch:
			b, _ := json.Marshal(ev)
			_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
			fl.Flush()
		}
	}
}

// ---- helpers ----

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

func noContent(w http.ResponseWriter) { w.WriteHeader(http.StatusNoContent) }

func decode(r *http.Request, v any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<20))
	if err := dec.Decode(v); err != nil {
		return fmt.Errorf("invalid JSON body: %w", err)
	}
	return nil
}

// ---- routes ----

// Routes lists every method+path the handler serves; the parity test checks
// it against src/lib/client/httpClient.ts and api.ts.
var Routes = []string{
	"GET /servers", "POST /servers", "POST /servers/verify", "DELETE /servers/{id}",
	"POST /servers/{id}/test-ssh", "POST /servers/{id}/reset-tofu",
	"GET /snis", "POST /snis", "POST /snis/import", "PUT /snis/{id}/tags", "PATCH /snis/{id}/flags", "DELETE /snis/{id}",
	"POST /snis/update-db",
	"GET /settings", "PUT /settings", "GET /dashboard",
	"GET /scans", "POST /scans", "POST /scans/cancel", "GET /scans/{id}/results",
	"GET /history/{domain}", "GET /asn/status", "POST /discover",
	"GET /events/scan", "GET /events/discover",
}

// Handler returns the /api/v1 mux (paths relative to the API base).
// Authentication is applied by the caller.
func (a *App) Handler() http.Handler {
	mux := http.NewServeMux()
	if a.hashem != nil {
		a.hashem.routes(mux)
	}

	mux.HandleFunc("GET /servers", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, a.Store.ListServers())
	})
	mux.HandleFunc("POST /servers", func(w http.ResponseWriter, r *http.Request) {
		var in ServerInput
		if err := decode(r, &in); err != nil {
			writeErr(w, 400, err)
			return
		}
		sv, err := a.Store.SaveServer(in)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, 200, sv)
	})
	mux.HandleFunc("POST /servers/verify", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Input           ServerInput `json:"input"`
			TrustNewHost    bool        `json:"trustNewHost"`
			TrustChangedKey bool        `json:"trustChangedKey"`
		}
		if err := decode(r, &body); err != nil {
			writeErr(w, 400, err)
			return
		}
		res, err := a.VerifyAndSave(r.Context(), body.Input, body.TrustNewHost, body.TrustChangedKey)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, 200, res)
	})
	mux.HandleFunc("DELETE /servers/{id}", func(w http.ResponseWriter, r *http.Request) {
		if err := a.Store.DeleteServer(r.PathValue("id")); err != nil {
			writeErr(w, 500, err)
			return
		}
		noContent(w)
	})
	mux.HandleFunc("POST /servers/{id}/test-ssh", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			TrustNewHost bool `json:"trustNewHost"`
		}
		_ = decode(r, &body)
		sv, ok := a.Store.GetServer(r.PathValue("id"))
		if !ok {
			writeErr(w, 404, errors.New("Server not found"))
			return
		}
		writeJSON(w, 200, a.TestServer(r.Context(), sv, body.TrustNewHost))
	})
	mux.HandleFunc("POST /servers/{id}/reset-tofu", func(w http.ResponseWriter, r *http.Request) {
		if err := a.Store.ResetTofu(r.PathValue("id")); err != nil {
			writeErr(w, 500, err)
			return
		}
		noContent(w)
	})

	mux.HandleFunc("GET /snis", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, a.Store.ListSnis())
	})
	mux.HandleFunc("POST /snis", func(w http.ResponseWriter, r *http.Request) {
		var in SniInput
		if err := decode(r, &in); err != nil {
			writeErr(w, 400, err)
			return
		}
		rec, err := a.Store.AddSni(in)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, 200, rec)
	})
	mux.HandleFunc("POST /snis/import", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Items []SniInput `json:"items"`
		}
		if err := decode(r, &body); err != nil {
			writeErr(w, 400, err)
			return
		}
		n, err := a.Store.BulkImportSnis(body.Items)
		if err != nil {
			writeErr(w, 500, err)
			return
		}
		writeJSON(w, 200, n)
	})
	mux.HandleFunc("PUT /snis/{id}/tags", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Tags []string `json:"tags"`
		}
		if err := decode(r, &body); err != nil {
			writeErr(w, 400, err)
			return
		}
		if err := a.Store.UpdateSniTags(r.PathValue("id"), body.Tags); err != nil {
			writeErr(w, 500, err)
			return
		}
		noContent(w)
	})
	mux.HandleFunc("PATCH /snis/{id}/flags", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			IsFavorite    *bool `json:"isFavorite"`
			IsBlacklisted *bool `json:"isBlacklisted"`
		}
		if err := decode(r, &body); err != nil {
			writeErr(w, 400, err)
			return
		}
		if err := a.Store.SetSniFlags(r.PathValue("id"), body.IsFavorite, body.IsBlacklisted); err != nil {
			writeErr(w, 500, err)
			return
		}
		noContent(w)
	})
	mux.HandleFunc("DELETE /snis/{id}", func(w http.ResponseWriter, r *http.Request) {
		if err := a.Store.DeleteSni(r.PathValue("id")); err != nil {
			writeErr(w, 500, err)
			return
		}
		noContent(w)
	})
	mux.HandleFunc("POST /snis/update-db", func(w http.ResponseWriter, r *http.Request) {
		res, err := a.UpdateSniDB(r.Context())
		if err != nil {
			writeErr(w, 502, err)
			return
		}
		writeJSON(w, 200, res)
	})

	mux.HandleFunc("GET /settings", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, a.Store.Settings())
	})
	mux.HandleFunc("PUT /settings", func(w http.ResponseWriter, r *http.Request) {
		s := DefaultSettings()
		if err := decode(r, &s); err != nil {
			writeErr(w, 400, err)
			return
		}
		if err := a.Store.SaveSettings(s); err != nil {
			writeErr(w, 400, err)
			return
		}
		noContent(w)
	})
	mux.HandleFunc("GET /dashboard", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, a.Store.Dashboard())
	})

	mux.HandleFunc("GET /scans", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, a.Store.ListScans())
	})
	mux.HandleFunc("POST /scans", func(w http.ResponseWriter, r *http.Request) {
		var in ScanStartInput
		if err := decode(r, &in); err != nil {
			writeErr(w, 400, err)
			return
		}
		id, err := a.StartScan(in)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, 200, map[string]string{"scanId": id})
	})
	mux.HandleFunc("POST /scans/cancel", func(w http.ResponseWriter, r *http.Request) {
		a.CancelScan()
		noContent(w)
	})
	mux.HandleFunc("GET /scans/{id}/results", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, a.Store.ScanResults(r.PathValue("id")))
	})
	mux.HandleFunc("GET /history/{domain}", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, a.Store.DomainHistory(r.PathValue("domain")))
	})
	mux.HandleFunc("GET /asn/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, a.ASN.Len())
	})
	mux.HandleFunc("POST /discover", func(w http.ResponseWriter, r *http.Request) {
		var in DiscoverStartInput
		if err := decode(r, &in); err != nil {
			writeErr(w, 400, err)
			return
		}
		if err := a.StartDiscover(in); err != nil {
			writeErr(w, 400, err)
			return
		}
		noContent(w)
	})
	mux.HandleFunc("GET /events/scan", func(w http.ResponseWriter, r *http.Request) {
		serveSSE(w, r, a.scanEvents)
	})
	mux.HandleFunc("GET /events/discover", func(w http.ResponseWriter, r *http.Request) {
		serveSSE(w, r, a.discoverEvents)
	})
	return mux
}

// TestServer mirrors the test_server_ssh command.
func (a *App) TestServer(ctx context.Context, sv Server, trustNewHost bool) SshTestResponse {
	resp, tofu := a.testWithCreds(ctx, sv, trustNewHost, a.creds(sv.ID))
	if resp.Status == "ok" {
		var fp, alg *string
		if tofu != nil {
			fp, alg = strp(tofu.fingerprint), strp(tofu.algorithm)
		}
		asn, org, country := a.asnMeta(sv.Host)
		_ = a.Store.UpdateConnectionMeta(sv.ID, fp, alg, asn, org, country)
	}
	return resp
}

func (a *App) asnMeta(host string) (*uint32, *string, *string) {
	info := a.ASN.Lookup(host)
	if info == nil {
		return nil, nil, nil
	}
	asn := info.ASN
	return &asn, strp(info.Org), strp(info.Country)
}

func (a *App) testWithCreds(ctx context.Context, sv Server, trustNewHost bool, creds sshCreds) (SshTestResponse, *tofuResult) {
	c, tofu, e := dialSSH(ctx, sv, trustNewHost, creds)
	if e != nil {
		return *e, nil
	}
	defer c.Close()
	arch, err := execCapture(c, "uname -m")
	if err != nil || arch == "" {
		arch = "unknown"
	}
	fp, alg := sv.HostKeyFingerprint, sv.HostKeyAlgorithm
	if tofu != nil {
		fp, alg = strp(tofu.fingerprint), strp(tofu.algorithm)
	}
	return SshTestResponse{
		Status: "ok", Fingerprint: fp, Algorithm: alg, RemoteArch: strp(arch),
		Message: fmt.Sprintf("Connected successfully (arch: %s)", arch),
	}, tofu
}

// VerifyAndSave mirrors verify_and_save_server: nothing is stored unless
// the SSH login really works.
func (a *App) VerifyAndSave(ctx context.Context, in ServerInput, trustNewHost, trustChangedKey bool) (VerifyAndSaveResponse, error) {
	in, err := normalizeServerInput(in)
	if err != nil {
		return VerifyAndSaveResponse{}, err
	}
	var existing *Server
	if in.ID != nil && *in.ID != "" {
		if sv, ok := a.Store.GetServer(*in.ID); ok {
			existing = &sv
		}
	}
	cand := Server{
		ID: "pending", Name: in.Name, Role: in.Role, Host: in.Host, Port: in.Port, Username: in.Username,
		AuthType: in.AuthType, KeyPath: in.KeyPath, RealityMode: "temp_responder", RealityPort: 443,
	}
	if in.RealityMode != nil {
		cand.RealityMode = *in.RealityMode
	}
	if in.RealityPort != nil {
		cand.RealityPort = *in.RealityPort
	}
	if existing != nil && !trustChangedKey {
		cand.HostKeyFingerprint, cand.HostKeyAlgorithm = existing.HostKeyFingerprint, existing.HostKeyAlgorithm
	}
	creds := sshCreds{}
	if existing != nil {
		creds = a.creds(existing.ID)
	}
	if in.Secret != nil && *in.Secret != "" {
		creds.Secret = *in.Secret
	}
	if in.InlineKey != nil && strings.TrimSpace(*in.InlineKey) != "" {
		creds.InlineKey = *in.InlineKey
	}
	resp, tofu := a.testWithCreds(ctx, cand, trustNewHost || trustChangedKey, creds)
	if resp.Status != "ok" {
		return VerifyAndSaveResponse{Test: resp}, nil
	}
	saved, err := a.Store.SaveServer(in)
	if err != nil {
		return VerifyAndSaveResponse{}, err
	}
	fp, alg := resp.Fingerprint, resp.Algorithm
	if tofu != nil {
		fp, alg = strp(tofu.fingerprint), strp(tofu.algorithm)
	}
	asn, org, country := a.asnMeta(saved.Host)
	_ = a.Store.UpdateConnectionMeta(saved.ID, fp, alg, asn, org, country)
	if sv, ok := a.Store.GetServer(saved.ID); ok {
		saved = sv
	}
	return VerifyAndSaveResponse{Test: resp, Server: &saved}, nil
}

// ---- SNI list over-the-air update (update_sni_database) ----

type SniDBSource struct{ Name, DBURL, HashURL string }

var defaultSniDBSources = []SniDBSource{
	{"github", "https://github.com/pdnczone/jafar/releases/latest/download/sni-db.json", "https://github.com/pdnczone/jafar/releases/latest/download/sni-db.sha256"},
	{"pdnczone-mirror", "https://pdnczone.com/dl/github.com/pdnczone/jafar/releases/latest/download/sni-db.json", "https://pdnczone.com/dl/github.com/pdnczone/jafar/releases/latest/download/sni-db.sha256"},
}

type SniDBUpdateResult struct {
	Source string `json:"source"`
	Added  int    `json:"added"`
	SHA256 string `json:"sha256"`
}

func (a *App) UpdateSniDB(ctx context.Context) (SniDBUpdateResult, error) {
	client := &http.Client{Timeout: 15 * time.Second}
	get := func(url string) ([]byte, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return nil, err
		}
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
		}
		return io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	}
	last := "no source available"
	for _, src := range a.SniDBURLs {
		h, err := get(src.HashURL)
		if err != nil {
			last = fmt.Sprintf("%s hash error: %v", src.Name, err)
			continue
		}
		fields := strings.Fields(string(h))
		if len(fields) == 0 || len(fields[0]) != 64 {
			last = src.Name + " returned invalid sha256 manifest"
			continue
		}
		want := strings.ToLower(fields[0])
		body, err := get(src.DBURL)
		if err != nil {
			last = fmt.Sprintf("%s db error: %v", src.Name, err)
			continue
		}
		sum := sha256.Sum256(body)
		got := hex.EncodeToString(sum[:])
		if got != want {
			last = src.Name + " SHA-256 mismatch (refused)"
			continue
		}
		n, err := a.Store.UpsertSniDB(body)
		if err != nil {
			return SniDBUpdateResult{}, err
		}
		return SniDBUpdateResult{Source: src.Name, Added: n, SHA256: got}, nil
	}
	return SniDBUpdateResult{}, errors.New("SNI list update failed: " + last)
}
