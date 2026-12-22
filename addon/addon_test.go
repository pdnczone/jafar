package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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
	if m.Slug != "jafar" || m.Version != addonVersion {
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

	// 4. Deliver signed node.connected event -> verified by kit -> the fleet is read again
	evPayload := []byte(`{"v":1,"id":1,"event":"node.connected","time":1765627200,"data":{"nodeId":1,"name":"Tehran-01","status":"connected"}}`)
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

	select {
	case <-srv.fleet.kick:
	default:
		t.Fatal("node.connected did not ask for a sync")
	}
}
