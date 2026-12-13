package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jafar-project/jafar/core/hashem"
)

func main() {
	port := flag.Int("port", 34821, "HTTP listen port")
	webDir := flag.String("web-dir", "/opt/jafar/web", "Static web UI directory")
	dataDir := flag.String("data-dir", "/var/opt/jafar", "Persistent data directory")
	issuerPubPath := flag.String("issuer-pub", "/opt/jafar/hashem-issuer.pub", "Hashem SSO Ed25519 public key")
	flag.Parse()

	_ = os.MkdirAll(*dataDir, 0700)

	var verifier *hashem.SSOVerifier
	if b, err := os.ReadFile(*issuerPubPath); err == nil {
		if raw, derr := base64.StdEncoding.DecodeString(strings.TrimSpace(string(b))); derr == nil && len(raw) == ed25519.PublicKeySize {
			verifier = hashem.NewSSOVerifier(ed25519.PublicKey(raw))
		}
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":  "ok",
			"service": "jafar-server",
			"version": "0.0.1",
			"time":    time.Now().UTC().Format(time.RFC3339),
		})
	})

	mux.HandleFunc("POST /api/sso/exchange", func(w http.ResponseWriter, r *http.Request) {
		if verifier == nil {
			http.Error(w, `{"error":"sso issuer key not configured"}`, http.StatusServiceUnavailable)
			return
		}
		var body struct {
			Token string `json:"token"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, `{"error":"invalid json"}`, http.StatusBadRequest)
			return
		}
		p, err := verifier.Verify(body.Token, time.Now())
		if err != nil {
			http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusUnauthorized)
			return
		}
		http.SetCookie(w, &http.Cookie{
			Name:     "jafar_session",
			Value:    p.Role + ":" + p.Sub,
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   3600,
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":     "ok",
			"role":       p.Role,
			"sub":        p.Sub,
			"theme":      p.Theme,
			"lang":       p.Lang,
			"return_url": p.ReturnURL,
		})
	})

	mux.HandleFunc("GET /auth/sso", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(`<!doctype html><html><body><script>
const m = location.hash.match(/token=([^&]+)/);
if (m) {
  fetch('/api/sso/exchange', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({token:decodeURIComponent(m[1])})})
    .then(r => r.ok ? location.replace('/?hashem=1') : document.body.textContent = 'SSO verification failed');
} else { document.body.textContent = 'Missing SSO token'; }
</script></body></html>`))
	})

	// Static web UI
	absWeb, _ := filepath.Abs(*webDir)
	fs := http.FileServer(http.Dir(absWeb))
	mux.Handle("/", fs)

	addr := fmt.Sprintf("0.0.0.0:%d", *port)
	log.Printf("jafar-server v0.0.1 listening on %s (web=%s data=%s)", addr, absWeb, *dataDir)
	if os.Getenv("JAFAR_USE_HTTPS") == "1" {
		cert := os.Getenv("JAFAR_SSL_CERT")
		key := os.Getenv("JAFAR_SSL_KEY")
		if cert != "" && key != "" {
			log.Fatal(http.ListenAndServeTLS(addr, cert, key, mux))
		}
	}
	log.Fatal(http.ListenAndServe(addr, mux))
}
