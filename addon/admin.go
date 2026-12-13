package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/nx-panel/addon-kit/auth"
	"github.com/nx-panel/addon-kit/web"
)

// The addon's admin sign-in: one admin account whose first password is the
// install's admin_password answer (or a generated one, printed once to the
// log), sessions kept only as token hashes, and a per-address limiter.

const (
	adminUser      = "admin"
	sessionCookie  = "jafar_addon_session"
	sessionTTL     = 12 * time.Hour
	adminStoreFile = "admin.json"
)

type adminRecord struct {
	Username     string `json:"username"`
	PasswordHash string `json:"password_hash"`
}

type adminAuth struct {
	path     string
	limiter  *auth.Limiter
	mu       sync.Mutex
	rec      adminRecord
	sessions map[string]time.Time // token hash -> expiry
}

// loadAdminAuth reads the admin account, creating it on the first run and
// on a new install over old data (newInstall), from the install's answer.
func loadAdminAuth(dataDir string, newInstall bool, answer string, limiter *auth.Limiter) (*adminAuth, error) {
	a := &adminAuth{
		path:     filepath.Join(dataDir, adminStoreFile),
		limiter:  limiter,
		sessions: map[string]time.Time{},
	}
	b, err := os.ReadFile(a.path)
	if err == nil && !newInstall {
		if err := json.Unmarshal(b, &a.rec); err != nil {
			return nil, fmt.Errorf("read %s: %w", adminStoreFile, err)
		}
		if a.rec.PasswordHash != "" {
			return a, nil
		}
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	pass := answer
	generated := pass == ""
	if generated {
		pass = auth.RandomToken()[:20]
	}
	h, err := auth.HashPassword(pass)
	if err != nil {
		return nil, fmt.Errorf("admin password: %w", err)
	}
	a.rec = adminRecord{Username: adminUser, PasswordHash: h}
	if err := a.save(); err != nil {
		return nil, err
	}
	if generated {
		log.Printf("jafar-addon: admin sign-in created. Username: %s  Password: %s  (change it in Settings → Security)", adminUser, pass)
	}
	return a, nil
}

func (a *adminAuth) save() error {
	b, err := json.MarshalIndent(a.rec, "", "  ")
	if err != nil {
		return err
	}
	tmp := a.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, a.path)
}

func (a *adminAuth) newSession(now time.Time) string {
	tok := auth.RandomToken()
	a.mu.Lock()
	defer a.mu.Unlock()
	for k, exp := range a.sessions {
		if now.After(exp) {
			delete(a.sessions, k)
		}
	}
	a.sessions[auth.HashToken(tok)] = now.Add(sessionTTL)
	return tok
}

func (a *adminAuth) valid(tok string, now time.Time) bool {
	if tok == "" {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	k := auth.HashToken(tok)
	exp, ok := a.sessions[k]
	if !ok || now.After(exp) {
		delete(a.sessions, k)
		return false
	}
	return true
}

func (a *adminAuth) signedIn(r *http.Request) bool {
	c, err := r.Cookie(sessionCookie)
	return err == nil && a.valid(c.Value, time.Now())
}

func (a *adminAuth) setCookie(w http.ResponseWriter, r *http.Request, tok string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    tok,
		Path:     web.CookiePath(web.BaseOf(r.Context())),
		HttpOnly: true,
		Secure:   r.TLS != nil,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   maxAge,
	})
}

// requireAPI guards JSON APIs: a session, and on writes a JSON body, which
// a cross-site form cannot send.
func (a *adminAuth) requireAPI(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !a.signedIn(r) {
			jsonError(w, http.StatusUnauthorized, "not signed in")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead &&
			!strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
			jsonError(w, http.StatusUnsupportedMediaType, "Content-Type must be application/json")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// requirePage sends a visitor without a session to the sign-in page.
func (a *adminAuth) requirePage(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !a.signedIn(r) {
			http.Redirect(w, r, "/login", http.StatusFound)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (a *adminAuth) mount(mux *http.ServeMux) {
	mux.HandleFunc("GET /login", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.WriteString(w, loginPage)
	})
	mux.HandleFunc("POST /api/auth/login", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Username string `json:"username"`
			Password string `json:"password"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
			jsonError(w, http.StatusBadRequest, "invalid json")
			return
		}
		done, ok := a.limiter.Try(auth.ClientAddr(r))
		if !ok {
			jsonError(w, http.StatusTooManyRequests, "too many failed attempts, try again in 15 minutes")
			return
		}
		a.mu.Lock()
		rec := a.rec
		a.mu.Unlock()
		good := body.Username == rec.Username && auth.CheckPassword(rec.PasswordHash, body.Password)
		done(!good)
		if !good {
			jsonError(w, http.StatusUnauthorized, "wrong username or password")
			return
		}
		a.setCookie(w, r, a.newSession(time.Now()), int(sessionTTL.Seconds()))
		writeJSONResp(w, map[string]any{"status": "ok"})
	})
	mux.Handle("POST /api/auth/logout", a.requireAPI(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c, err := r.Cookie(sessionCookie); err == nil {
			a.mu.Lock()
			delete(a.sessions, auth.HashToken(c.Value))
			a.mu.Unlock()
		}
		a.setCookie(w, r, "", -1)
		writeJSONResp(w, map[string]any{"status": "ok"})
	})))
	mux.Handle("GET /api/auth/me", a.requireAPI(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		a.mu.Lock()
		user := a.rec.Username
		a.mu.Unlock()
		writeJSONResp(w, map[string]any{
			"username":             user,
			"role":                 "admin",
			"must_change_password": false,
			"via_hashem_sso":       false,
			"totp_enabled":         false,
			"totp_available":       false,
		})
	})))
	mux.Handle("POST /api/auth/change-password", a.requireAPI(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			CurrentPassword string `json:"current_password"`
			NewPassword     string `json:"new_password"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
			jsonError(w, http.StatusBadRequest, "invalid json")
			return
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		if !auth.CheckPassword(a.rec.PasswordHash, body.CurrentPassword) {
			jsonError(w, http.StatusForbidden, "current password is wrong")
			return
		}
		h, err := auth.HashPassword(body.NewPassword)
		if err != nil {
			jsonError(w, http.StatusBadRequest, err.Error())
			return
		}
		old := a.rec
		a.rec.PasswordHash = h
		if err := a.save(); err != nil {
			a.rec = old
			jsonError(w, http.StatusInternalServerError, "could not save the new password")
			return
		}
		// Sign out every other session.
		keep := ""
		if c, err := r.Cookie(sessionCookie); err == nil {
			keep = auth.HashToken(c.Value)
		}
		for k := range a.sessions {
			if k != keep {
				delete(a.sessions, k)
			}
		}
		writeJSONResp(w, map[string]any{"status": "ok"})
	})))
}

func jsonError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func writeJSONResp(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

const loginPage = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Jafar — Sign in</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0B0C0E;color:#ECEEF2;font-family:system-ui,sans-serif}
form{width:300px;display:flex;flex-direction:column;gap:10px;padding:28px;border:1px solid #23262D;border-radius:10px;background:#111317}
h1{margin:0 0 6px;font-size:20px}input{padding:9px 10px;border-radius:6px;border:1px solid #2B2F37;background:#0B0C0E;color:inherit;font-size:14px}
button{padding:9px;border:0;border-radius:6px;background:#3DDC84;color:#0B0C0E;font-weight:600;cursor:pointer}#err{color:#FF7A7A;font-size:13px;min-height:16px}
</style></head><body>
<form id="f"><h1>Jafar</h1>
<input id="u" autocomplete="username" placeholder="Username" value="admin" required>
<input id="p" type="password" autocomplete="current-password" placeholder="Password" required autofocus>
<button type="submit">Sign in</button><div id="err"></div></form>
<script>
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await fetch('api/auth/login', {method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({username: document.getElementById('u').value, password: document.getElementById('p').value})});
  if (r.ok) { location.replace('./'); return; }
  let m = 'Sign-in failed'; try { m = (await r.json()).error || m } catch {}
  document.getElementById('err').textContent = m;
});
</script></body></html>`
