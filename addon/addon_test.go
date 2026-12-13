package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/nx-panel/addon-kit/addon"
	"github.com/nx-panel/addon-kit/manifest"
)

func TestManifestMatchesRootAndPassesCheck(t *testing.T) {
	rootBytes, err := os.ReadFile(filepath.Join("..", "nx-addon.json"))
	if err != nil {
		t.Fatalf("read root nx-addon.json: %v", err)
	}
	if !bytes.Equal(rootBytes, embeddedManifest) {
		t.Fatal("addon/nx-addon.json differs from root nx-addon.json")
	}
	m, err := manifest.Parse(embeddedManifest)
	if err != nil {
		t.Fatalf("manifest.Parse: %v", err)
	}
	if err := m.Check(); err != nil {
		t.Fatalf("manifest.Check: %v", err)
	}
	if m.Slug != "jafar" || m.Version != "1.1.0" {
		t.Fatalf("unexpected slug/version: %s %s", m.Slug, m.Version)
	}
}

func TestAddonRegistrationSignedEventAndHealth(t *testing.T) {
	t.Setenv("NX_CLAIM_CODE", "claim-test-123")
	dir := t.TempDir()
	srv, err := newJafarAddonServer(dir, "")
	if err != nil {
		t.Fatalf("newJafarAddonServer: %v", err)
	}
	h := srv.handler()

	// 1. /.well-known/nx-addon.json serves exact manifest
	rrMan := httptest.NewRecorder()
	h.ServeHTTP(rrMan, httptest.NewRequest("GET", "/.well-known/nx-addon.json", nil))
	if rrMan.Code != http.StatusOK || !bytes.Equal(rrMan.Body.Bytes(), embeddedManifest) {
		t.Fatalf("well-known manifest mismatch: code=%d", rrMan.Code)
	}

	// 2. /health returns 200
	rrHealth := httptest.NewRecorder()
	h.ServeHTTP(rrHealth, httptest.NewRequest("GET", "/health", nil))
	if rrHealth.Code != http.StatusOK {
		t.Fatalf("/health failed: %d %s", rrHealth.Code, rrHealth.Body.String())
	}

	// 3. Register via /nx/setup with claim code
	setupBody, _ := json.Marshal(manifest.SetupRequest{
		API:       1,
		ClaimCode: srv.kit.ClaimCode(),
		Token:     "nx_tok_test_123",
		Panel: manifest.SetupPanel{
			URL:     "https://nx.example.com",
			Version: "0.9.0",
		},
		Webhook: &manifest.SetupWebhook{
			Secret: "whsec_test_secret_999",
		},
	})
	rrSetup := httptest.NewRecorder()
	h.ServeHTTP(rrSetup, httptest.NewRequest("POST", "/nx/setup", bytes.NewReader(setupBody)))
	if rrSetup.Code != http.StatusOK && rrSetup.Code != http.StatusNoContent {
		t.Fatalf("/nx/setup failed: %d %s", rrSetup.Code, rrSetup.Body.String())
	}

	// 4. Deliver signed node.connected event -> verified by kit -> node marked New
	evPayload := []byte(`{"v":1,"id":1,"event":"node.connected","time":1765627200,"data":{"id":"node-ir-1","name":"Tehran-01","address":"185.141.104.22","country":"IR"}}`)
	ts := time.Now().Unix()
	sig := addon.Sign("whsec_test_secret_999", ts, evPayload)
	reqEv := httptest.NewRequest("POST", "/nx/events", bytes.NewReader(evPayload))
	reqEv.Header.Set("X-Nx-Signature", sig)
	rrEv := httptest.NewRecorder()
	h.ServeHTTP(rrEv, reqEv)
	if rrEv.Code != http.StatusOK && rrEv.Code != http.StatusNoContent {
		t.Fatalf("/nx/events failed: %d %s", rrEv.Code, rrEv.Body.String())
	}

	// The addon API needs the admin sign-in.
	rrAnon := httptest.NewRecorder()
	h.ServeHTTP(rrAnon, httptest.NewRequest("GET", "/api/nx/topology", nil))
	if rrAnon.Code != http.StatusUnauthorized {
		t.Fatalf("topology without sign-in: got %d, want 401", rrAnon.Code)
	}

	// Verify node appears in topology with new_nodes["node-ir-1"] == true
	rrTopo := httptest.NewRecorder()
	reqTopo := httptest.NewRequest("GET", "/api/nx/topology", nil)
	reqTopo.AddCookie(&http.Cookie{Name: sessionCookie, Value: srv.admin.newSession(time.Now())})
	h.ServeHTTP(rrTopo, reqTopo)
	if rrTopo.Code != http.StatusOK {
		t.Fatalf("topology failed: %d", rrTopo.Code)
	}
	var topo struct {
		NewNodes map[string]bool `json:"new_nodes"`
	}
	_ = json.Unmarshal(rrTopo.Body.Bytes(), &topo)
	if !topo.NewNodes["node-ir-1"] {
		t.Fatalf("expected node-ir-1 to be marked New, got %+v", topo.NewNodes)
	}
}

func TestNXApplier_ReadModifyWriteIdempotencyAndUndo(t *testing.T) {
	var mu sync.Mutex
	obj := map[string]any{
		"id":    "tun-1",
		"name":  "eu-reverse",
		"nodes": []any{"node-ir-1", "node-de-1"},
		"extra": "must-be-preserved",
		"realitySettings": map[string]any{
			"serverNames": []any{"www.old-sni.com"},
			"dest":        "www.old-sni.com:443",
			"privateKey":  "keep-this-secret",
		},
	}
	var gotIdempKeys []string

	fakePanel := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.URL.Path != "/api/v1/tunnels/tun-1" {
			http.NotFound(w, r)
			return
		}
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(obj)
			return
		}
		if r.Method == http.MethodPut {
			ik := r.Header.Get("Idempotency-Key")
			if ik == "" {
				http.Error(w, "missing Idempotency-Key", http.StatusBadRequest)
				return
			}
			gotIdempKeys = append(gotIdempKeys, ik)
			var next map[string]any
			if err := json.NewDecoder(r.Body).Decode(&next); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			obj = next
			_ = json.NewEncoder(w).Encode(obj)
			return
		}
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}))
	defer fakePanel.Close()

	ap := newNXApplier()
	ctx := context.Background()

	// Dry run returns diff without mutating
	diff, undoID, err := ap.Apply(ctx, fakePanel.URL, "tok", ApplyRequest{
		TargetKind: "tunnel",
		TargetID:   "tun-1",
		NewSNI:     "www.hetzner.com",
		DryRun:     true,
	})
	if err != nil || diff.OldSNI != "www.old-sni.com" || diff.NewSNI != "www.hetzner.com" || undoID != "" {
		t.Fatalf("unexpected dry_run: diff=%+v undo=%q err=%v", diff, undoID, err)
	}

	// Real apply: GET -> modify only serverNames/dest -> PUT with Idempotency-Key -> re-GET verify
	diff, undoID, err = ap.Apply(ctx, fakePanel.URL, "tok", ApplyRequest{
		TargetKind: "tunnel",
		TargetID:   "tun-1",
		NewSNI:     "www.hetzner.com",
		DryRun:     false,
	})
	if err != nil || undoID == "" {
		t.Fatalf("apply failed: undo=%q err=%v", undoID, err)
	}
	if obj["extra"] != "must-be-preserved" {
		t.Fatalf("RMW lost unrelated field: %+v", obj)
	}

	// Undo restores exact original SNI
	snap, err := ap.Undo(ctx, fakePanel.URL, "tok", undoID)
	if err != nil || snap.OldSNI != "www.old-sni.com" {
		t.Fatalf("undo failed: snap=%+v err=%v", snap, err)
	}
	if extractRealitySNI(obj) != "www.old-sni.com" {
		t.Fatalf("undo did not restore SNI: got %q", extractRealitySNI(obj))
	}
	if len(gotIdempKeys) != 2 {
		t.Fatalf("expected 2 Idempotency-Key headers (apply + undo), got %d", len(gotIdempKeys))
	}
}
