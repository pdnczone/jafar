package main

import (
	"context"
	"crypto/ed25519"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jafar-project/jafar/core/hashem"
	"github.com/jafar-project/jafar/core/webapi"
	"golang.org/x/crypto/acme/autocert"
)

const loginHTML = `<!doctype html>
<html lang="en" class="dark">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Jafar — Sign in</title>
<style>
:root{--bg:#0B0C0E;--surface:#111317;--raised:#181B20;--border:#23272F;--text:#ECEEF2;--muted:#8C929D;--accent:#3DDC97;--fail:#E05252;}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:16px}
.card{width:100%;max-width:400px;background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:28px;box-shadow:0 20px 50px rgba(0,0,0,.45)}
.brand{text-align:center;margin-bottom:20px}.brand h1{margin:8px 0 2px;font-size:22px;letter-spacing:-.02em}.brand p{margin:0;font-size:12px;color:var(--muted)}
label{display:block;font-size:12px;font-weight:500;margin:12px 0 6px}
input{width:100%;height:40px;background:var(--bg);border:1px solid var(--border);border-radius:8px;color:var(--text);padding:0 12px;font-size:14px;outline:none}
input:focus{border-color:var(--accent)}
button{margin-top:18px;width:100%;height:44px;border:0;border-radius:8px;background:var(--accent);color:#0B0C0E;font-weight:600;font-size:14px;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}
.err{margin-top:12px;padding:10px 12px;border-radius:8px;background:rgba(224,82,82,.12);border:1px solid rgba(224,82,82,.4);color:#ff8a8a;font-size:12.5px;display:none}
.hidden{display:none}
</style>
</head>
<body>
<div class="card">
  <div class="brand">
    <svg width="64" height="28" viewBox="0 0 120 50" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="32" cy="25" r="20" stroke="#3DDC97" stroke-width="4"/><circle cx="32" cy="25" r="7" fill="#3DDC97"/><circle cx="88" cy="25" r="20" stroke="#3DDC97" stroke-width="4"/><circle cx="88" cy="25" r="7" fill="#3DDC97"/><path d="M52 25H68" stroke="#3DDC97" stroke-width="4" stroke-linecap="round"/></svg>
    <h1>Jafar</h1>
    <p id="sub">Sign in to your Jafar server</p>
  </div>
  <form id="loginForm">
    <label for="u">Username</label><input id="u" autocomplete="username" required>
    <label for="p">Password</label><input id="p" type="password" autocomplete="current-password" required>
    <div id="totpWrap" class="hidden"><label for="t">2FA code</label><input id="t" inputmode="numeric" placeholder="123456"></div>
    <div id="err" class="err"></div>
    <button type="submit" id="btn">Sign in</button>
  </form>
  <form id="pwForm" class="hidden">
    <p style="font-size:12.5px;color:var(--muted);margin:0 0 8px">First login: set a new password (min 8 characters).</p>
    <label for="cur">Current password</label><input id="cur" type="password" required>
    <label for="np">New password</label><input id="np" type="password" minlength="8" required>
    <div id="err2" class="err"></div>
    <button type="submit" id="btn2">Save new password</button>
  </form>
</div>
<script>
const base = location.pathname.replace(/\/(login|change-password)\/?$/, '');
const lf = document.getElementById('loginForm'), pf = document.getElementById('pwForm');
const err = document.getElementById('err'), err2 = document.getElementById('err2');
if (location.pathname.endsWith('/change-password')) { lf.classList.add('hidden'); pf.classList.remove('hidden'); }
lf.onsubmit = async (e) => {
  e.preventDefault(); err.style.display='none';
  const r = await fetch(base + '/api/auth/login', {method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({username:u.value, password:p.value, totp:t.value})});
  const d = await r.json().catch(()=>({}));
  if (!r.ok) {
    if (d.error === 'totp_required') { document.getElementById('totpWrap').classList.remove('hidden'); err.textContent='Enter your 6-digit 2FA code.'; }
    else err.textContent = d.error || 'Sign in failed';
    err.style.display='block'; return;
  }
  if (d.must_change_password) { lf.classList.add('hidden'); pf.classList.remove('hidden'); cur.value = p.value; return; }
  location.replace(base + '/');
};
pf.onsubmit = async (e) => {
  e.preventDefault(); err2.style.display='none';
  const r = await fetch(base + '/api/auth/change-password', {method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({current_password:cur.value, new_password:np.value})});
  const d = await r.json().catch(()=>({}));
  if (!r.ok) { err2.textContent = d.error || 'Failed'; err2.style.display='block'; return; }
  location.replace(base + '/');
};
</script>
</body></html>`

func main() {
	if handled, code := runSubcommand(os.Args[1:]); handled {
		os.Exit(code)
	}

	portFlag := flag.Int("port", 0, "Listen port (overrides config.json)")
	basePathFlag := flag.String("path", "", "URL base path (overrides config.json)")
	domainFlag := flag.String("domain", "", "ACME domain for Let's Encrypt HTTPS")
	webDir := flag.String("web-dir", "/opt/jafar/web", "Static web UI directory")
	dataDir := flag.String("data-dir", "/var/opt/jafar", "Persistent data directory")
	issuerPubPath := flag.String("issuer-pub", "/opt/jafar/hashem-issuer.pub", "Hashem SSO Ed25519 public key")
	httpOnly := flag.Bool("http-only", false, "Serve plain HTTP (for local/dev testing only)")
	probesDir := flag.String("probes-dir", "/opt/jafar/probes", "Directory with sni-probe-linux-{amd64,arm64}")
	probeBin := flag.String("probe-bin", "", "Probe binary run on this server (default: the one for this CPU in --probes-dir)")
	sniDBPath := flag.String("sni-db", "/opt/jafar/sni-db.json", "Bundled SNI database (sni-db.json)")
	asnDBPath := flag.String("asn-db", "/opt/jafar/ip2asn-v4-u32.tsv.gz", "Offline IP-to-ASN table")
	flag.Parse()

	_ = os.MkdirAll(*dataDir, 0700)

	cfg, cfgErr := loadServerConfig(*dataDir)
	standaloneAuth := cfgErr == nil && cfg.PasswordHash != ""
	if cfg.Port == 0 {
		cfg.Port = 34821
	}
	if *portFlag > 0 {
		cfg.Port = *portFlag
	}
	if *basePathFlag != "" {
		cfg.BasePath = strings.Trim(*basePathFlag, "/")
	}
	if *domainFlag != "" {
		cfg.Domain = strings.TrimSpace(*domainFlag)
	}

	auth := newAuthManager(*dataDir, cfg)

	var verifier *hashem.SSOVerifier
	if b, err := os.ReadFile(*issuerPubPath); err == nil {
		if raw, derr := base64.StdEncoding.DecodeString(strings.TrimSpace(string(b))); derr == nil && len(raw) == ed25519.PublicKeySize {
			verifier = hashem.NewSSOVerifier(ed25519.PublicKey(raw))
		}
	}

	prefix := ""
	if cfg.BasePath != "" {
		prefix = "/" + strings.Trim(cfg.BasePath, "/")
	}

	cookieSecure := !*httpOnly

	mux := http.NewServeMux()

	healthHandler := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":          "ok",
			"service":         "jafar-server",
			"version":         jafarVersion,
			"standalone_auth": standaloneAuth,
			"hashem_sso":      verifier != nil,
			"time":            time.Now().UTC().Format(time.RFC3339),
		})
	}
	mux.HandleFunc("GET /health", healthHandler)
	if prefix != "" {
		mux.HandleFunc("GET "+prefix+"/health", healthHandler)
	}

	// Standalone Auth Endpoints
	mux.HandleFunc("GET "+prefix+"/login", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(loginHTML))
	})
	mux.HandleFunc("GET "+prefix+"/change-password", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(loginHTML))
	})
	mux.HandleFunc("POST "+prefix+"/api/auth/login", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Username string `json:"username"`
			Password string `json:"password"`
			TOTP     string `json:"totp"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
			http.Error(w, `{"error":"invalid json"}`, http.StatusBadRequest)
			return
		}
		tok, ent, status, err := auth.login(body.Username, body.Password, body.TOTP, time.Now())
		if err != nil {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
			return
		}
		http.SetCookie(w, &http.Cookie{
			Name:     "jafar_session",
			Value:    tok,
			Path:     "/",
			HttpOnly: true,
			Secure:   cookieSecure,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   int(sessionTTL.Seconds()),
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":               "ok",
			"username":             ent.Username,
			"role":                 ent.Role,
			"must_change_password": ent.MustChangePassword,
		})
	})

	mux.HandleFunc("POST "+prefix+"/api/auth/change-password", func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("jafar_session")
		if err != nil {
			http.Error(w, `{"error":"not signed in"}`, http.StatusUnauthorized)
			return
		}
		if _, ok := auth.getSession(c.Value, time.Now()); !ok {
			http.Error(w, `{"error":"session expired"}`, http.StatusUnauthorized)
			return
		}
		var body struct {
			CurrentPassword string `json:"current_password"`
			NewPassword     string `json:"new_password"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
			http.Error(w, `{"error":"invalid json"}`, http.StatusBadRequest)
			return
		}
		if err := auth.changePassword(c.Value, body.CurrentPassword, body.NewPassword); err != nil {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok"})
	})

	mux.HandleFunc("POST "+prefix+"/api/auth/totp/setup", func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("jafar_session")
		if err != nil {
			http.Error(w, `{"error":"not signed in"}`, http.StatusUnauthorized)
			return
		}
		ent, ok := auth.getSession(c.Value, time.Now())
		if !ok || ent.Role != "admin" {
			http.Error(w, `{"error":"forbidden"}`, http.StatusForbidden)
			return
		}
		sec := auth.beginTOTPSetup()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"secret":  sec,
			"otpauth": fmt.Sprintf("otpauth://totp/Jafar:%s?secret=%s&issuer=Jafar", url.PathEscape(ent.Username), sec),
		})
	})

	mux.HandleFunc("POST "+prefix+"/api/auth/totp/enable", func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("jafar_session")
		if err != nil {
			http.Error(w, `{"error":"not signed in"}`, http.StatusUnauthorized)
			return
		}
		ent, ok := auth.getSession(c.Value, time.Now())
		if !ok || ent.Role != "admin" {
			http.Error(w, `{"error":"forbidden"}`, http.StatusForbidden)
			return
		}
		var body struct {
			Code string `json:"code"`
		}
		_ = json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&body)
		if err := auth.enableTOTP(strings.TrimSpace(body.Code), time.Now()); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "totp_enabled": true})
	})

	mux.HandleFunc("POST "+prefix+"/api/auth/totp/disable", func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("jafar_session")
		if err != nil {
			writeJSONError(w, http.StatusUnauthorized, "not signed in")
			return
		}
		ent, ok := auth.getSession(c.Value, time.Now())
		if !ok || ent.Role != "admin" {
			writeJSONError(w, http.StatusForbidden, "forbidden")
			return
		}
		var body struct {
			Password string `json:"password"`
		}
		_ = json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&body)
		if err := auth.disableTOTP(body.Password); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "totp_enabled": false})
	})

	mux.HandleFunc("POST "+prefix+"/api/auth/logout", func(w http.ResponseWriter, r *http.Request) {
		if c, err := r.Cookie("jafar_session"); err == nil {
			auth.logout(c.Value)
		}
		http.SetCookie(w, &http.Cookie{Name: "jafar_session", Value: "", Path: "/", MaxAge: -1})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok"})
	})

	mux.HandleFunc("GET "+prefix+"/api/auth/me", func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("jafar_session")
		if err != nil {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		ent, ok := auth.getSession(c.Value, time.Now())
		if !ok {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"username":             ent.Username,
			"role":                 ent.Role,
			"must_change_password": ent.MustChangePassword,
			"via_hashem_sso":       ent.ViaHashemSSO,
			"totp_enabled":         auth.totpEnabled(),
		})
	})

	// Hashem SSO endpoints (preserved)
	mux.HandleFunc("POST /api/sso/exchange", func(w http.ResponseWriter, r *http.Request) {
		if verifier == nil {
			http.Error(w, `{"error":"sso issuer key not configured"}`, http.StatusServiceUnavailable)
			return
		}
		var body struct {
			Token string `json:"token"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&body); err != nil {
			http.Error(w, `{"error":"invalid json"}`, http.StatusBadRequest)
			return
		}
		p, err := verifier.Verify(body.Token, time.Now())
		if err != nil {
			http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusUnauthorized)
			return
		}
		tok := auth.createSSOSession(p.Sub, p.Role, time.Now())
		http.SetCookie(w, &http.Cookie{
			Name:     "jafar_session",
			Value:    tok,
			Path:     "/",
			HttpOnly: true,
			Secure:   cookieSecure,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   7200,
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

	// Local Hashem fleet proxy (used when running as Hashem addon)
	fleetSock := os.Getenv("JAFAR_HASHEM_SOCK")
	if fleetSock == "" {
		fleetSock = "/var/opt/jafar/hashem-fleet.sock"
	}
	fleetTokPath := os.Getenv("JAFAR_HASHEM_TOKEN_FILE")
	if fleetTokPath == "" {
		fleetTokPath = "/opt/jafar/fleet.token"
	}
	mux.HandleFunc("/api/hashem/proxy/", func(w http.ResponseWriter, r *http.Request) {
		if c, err := r.Cookie("jafar_session"); err != nil {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		} else if ent, ok := auth.getSession(c.Value, time.Now()); !ok {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		} else if ent.Role == "viewer" && r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, `{"error":"viewer role is read-only"}`, http.StatusForbidden)
			return
		}
		tokBytes, err := os.ReadFile(fleetTokPath)
		if err != nil {
			http.Error(w, `{"error":"hashem fleet token unavailable"}`, http.StatusServiceUnavailable)
			return
		}
		targetPath := strings.TrimPrefix(r.URL.Path, "/api/hashem/proxy")
		if r.URL.RawQuery != "" {
			targetPath += "?" + r.URL.RawQuery
		}
		tr := &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return (&net.Dialer{}).DialContext(ctx, "unix", fleetSock)
			},
		}
		client := &http.Client{Transport: tr, Timeout: 30 * time.Second}
		req, err := http.NewRequestWithContext(r.Context(), r.Method, "http://hashem.local"+targetPath, r.Body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(tokBytes)))
		if ct := r.Header.Get("Content-Type"); ct != "" {
			req.Header.Set("Content-Type", ct)
		}
		resp, err := client.Do(req)
		if err != nil {
			http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		for k, vs := range resp.Header {
			for _, v := range vs {
				w.Header().Add(k, v)
			}
		}
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	})

	// Scanner API used by the web UI (src/lib/client/httpClient.ts).
	app, err := webapi.New(webapi.Options{
		DataDir:   filepath.Join(*dataDir, "app"),
		SniDBPath: *sniDBPath,
		AsnDBPath: *asnDBPath,
		ProbesDir: *probesDir,
		LocalBin:  *probeBin,

		HashemLink: true,
	})
	if err != nil {
		log.Fatalf("jafar-server: cannot open data store: %v", err)
	}
	go app.RunScheduler(context.Background())
	apiPrefix := prefix + "/api/v1"
	mux.Handle(apiPrefix+"/", requireAPISession(auth, http.StripPrefix(apiPrefix, app.Handler())))

	// Static web UI (protected by standalone auth when enabled)
	absWeb, _ := filepath.Abs(*webDir)
	fs := http.FileServer(http.Dir(absWeb))
	serveUI := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !standaloneAuth && verifier != nil {
			// Hashem addon mode: only users who came through Hashem SSO.
			if c, err := r.Cookie("jafar_session"); err != nil {
				http.Error(w, "Open Jafar from your Hashem panel.", http.StatusUnauthorized)
				return
			} else if _, ok := auth.getSession(c.Value, time.Now()); !ok {
				http.Error(w, "Your session expired. Open Jafar again from your Hashem panel.", http.StatusUnauthorized)
				return
			}
		}
		if standaloneAuth {
			c, err := r.Cookie("jafar_session")
			ent, ok := sessionEntry{}, false
			if err == nil {
				ent, ok = auth.getSession(c.Value, time.Now())
			}
			if !ok {
				http.Redirect(w, r, prefix+"/login", http.StatusFound)
				return
			}
			if ent.MustChangePassword {
				http.Redirect(w, r, prefix+"/change-password", http.StatusFound)
				return
			}
		}
		fs.ServeHTTP(w, r)
	})

	if prefix != "" {
		mux.Handle(prefix+"/", http.StripPrefix(prefix, serveUI))
		mux.HandleFunc("GET "+prefix, func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, prefix+"/", http.StatusMovedPermanently)
		})
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			http.NotFound(w, r)
		})
	} else {
		mux.Handle("/", serveUI)
	}

	addr := fmt.Sprintf("0.0.0.0:%d", cfg.Port)
	log.Printf("jafar-server v%s listening on %s (prefix=%q web=%s data=%s)", jafarVersion, addr, prefix, absWeb, *dataDir)

	if *httpOnly {
		log.Fatal(http.ListenAndServe(addr, mux))
	}

	// 1. Hashem-provided TLS cert via env
	if os.Getenv("JAFAR_USE_HTTPS") == "1" {
		cert := os.Getenv("JAFAR_SSL_CERT")
		key := os.Getenv("JAFAR_SSL_KEY")
		if cert != "" && key != "" {
			log.Fatal(http.ListenAndServeTLS(addr, cert, key, mux))
		}
	}

	// 2. ACME Let's Encrypt when --domain is configured
	if cfg.Domain != "" {
		cacheDir := filepath.Join(*dataDir, "acme-cache")
		_ = os.MkdirAll(cacheDir, 0700)
		m := &autocert.Manager{
			Prompt:     autocert.AcceptTOS,
			HostPolicy: autocert.HostWhitelist(cfg.Domain),
			Cache:      autocert.DirCache(cacheDir),
		}
		go func() {
			_ = http.ListenAndServe(":80", m.HTTPHandler(nil))
		}()
		srv := &http.Server{
			Addr:      addr,
			Handler:   mux,
			TLSConfig: &tls.Config{GetCertificate: m.GetCertificate, MinVersion: tls.VersionTLS12},
		}
		log.Fatal(srv.ListenAndServeTLS("", ""))
	}

	// 3. Standalone default: auto-generated self-signed TLS certificate
	if standaloneAuth {
		certPath, keyPath, err := ensureSelfSignedCert(*dataDir)
		if err != nil {
			log.Fatalf("self-signed TLS error: %v", err)
		}
		log.Fatal(http.ListenAndServeTLS(addr, certPath, keyPath, mux))
	}

	log.Fatal(http.ListenAndServe(addr, mux))
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// requireAPISession guards /api/v1: a valid session is always required
// (local login or Hashem SSO), and the viewer role is read-only.
func requireAPISession(auth *authManager, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("jafar_session")
		if err != nil {
			writeJSONError(w, http.StatusUnauthorized, "not signed in")
			return
		}
		ent, ok := auth.getSession(c.Value, time.Now())
		if !ok {
			writeJSONError(w, http.StatusUnauthorized, "session expired")
			return
		}
		if ent.MustChangePassword {
			writeJSONError(w, http.StatusForbidden, "change your password first")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if ent.Role == "viewer" {
				writeJSONError(w, http.StatusForbidden, "viewer role is read-only")
				return
			}
			// CSRF defence in depth: browsers cannot send this cross-site without CORS.
			if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
				writeJSONError(w, http.StatusUnsupportedMediaType, "Content-Type must be application/json")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
