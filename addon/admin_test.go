package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/nx-panel/addon-kit/web"
)

func newTestAddon(t *testing.T, password string) (*jafarAddonServer, http.Handler) {
	t.Helper()
	t.Setenv("NX_CLAIM_CODE", "claim-admin-test")
	t.Setenv("NX_OPT_ADMIN_PASSWORD", password)
	dir := t.TempDir()
	webDir := filepath.Join(dir, "web")
	if err := os.MkdirAll(webDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(webDir, "index.html"), []byte("<html>panel</html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv, err := newJafarAddonServer(filepath.Join(dir, "data"), webDir)
	if err != nil {
		t.Fatal(err)
	}
	return srv, web.Mount("/s3cret", srv.handler(), "/health")
}

func serve(h http.Handler, method, path, body, cookie string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if cookie != "" {
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: cookie})
	}
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	return rr
}

func sessionFrom(t *testing.T, rr *httptest.ResponseRecorder) string {
	t.Helper()
	for _, c := range rr.Result().Cookies() {
		if c.Name == sessionCookie {
			if c.Path != "/s3cret/" || !c.HttpOnly {
				t.Fatalf("session cookie path=%q httpOnly=%v", c.Path, c.HttpOnly)
			}
			return c.Value
		}
	}
	t.Fatalf("no session cookie (code %d: %s)", rr.Code, rr.Body.String())
	return ""
}

func TestAddonSecretPathAndAdminSignIn(t *testing.T) {
	_, h := newTestAddon(t, "Corr3ct-horse-battery")

	// Nothing but /health answers outside the secret path.
	if c := serve(h, "GET", "/", "", "").Code; c != 404 {
		t.Fatalf("root UI outside the path: %d", c)
	}
	if c := serve(h, "GET", "/api/nx/topology", "", "").Code; c != 404 {
		t.Fatalf("API outside the path: %d", c)
	}
	if c := serve(h, "GET", "/health", "", "").Code; c != 200 {
		t.Fatalf("/health at root: %d", c)
	}

	// The panel and every API need a session.
	rr := serve(h, "GET", "/s3cret/", "", "")
	if rr.Code != http.StatusFound || rr.Header().Get("Location") != "/s3cret/login" {
		t.Fatalf("UI without session: %d %q", rr.Code, rr.Header().Get("Location"))
	}
	for _, p := range []string{"/s3cret/api/nx/topology", "/s3cret/api/auth/me"} {
		if c := serve(h, "GET", p, "", "").Code; c != 401 {
			t.Fatalf("%s without session: %d", p, c)
		}
	}
	if c := serve(h, "POST", "/s3cret/api/nx/apply", `{}`, "").Code; c != 401 {
		t.Fatalf("apply without session: %d", c)
	}
	if c := serve(h, "GET", "/s3cret/login", "", "").Code; c != 200 {
		t.Fatalf("login page: %d", c)
	}

	// Wrong password, then the install's answer.
	if c := serve(h, "POST", "/s3cret/api/auth/login", `{"username":"admin","password":"nope-nope-nope"}`, "").Code; c != 401 {
		t.Fatalf("wrong password: %d", c)
	}
	tok := sessionFrom(t, serve(h, "POST", "/s3cret/api/auth/login", `{"username":"admin","password":"Corr3ct-horse-battery"}`, ""))
	if c := serve(h, "GET", "/s3cret/", "", tok).Code; c != 200 {
		t.Fatalf("UI with session: %d", c)
	}
	if rr := serve(h, "GET", "/s3cret/api/auth/me", "", tok); rr.Code != 200 || !strings.Contains(rr.Body.String(), `"username":"admin"`) {
		t.Fatalf("me: %d %s", rr.Code, rr.Body.String())
	}
	// A write without a JSON body type is refused (CSRF defence).
	req := httptest.NewRequest("POST", "/s3cret/api/nx/override", strings.NewReader("node_id=x"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: tok})
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("form post: %d", rr.Code)
	}

	// Change password: the other session is signed out, this one stays.
	other := sessionFrom(t, serve(h, "POST", "/s3cret/api/auth/login", `{"username":"admin","password":"Corr3ct-horse-battery"}`, ""))
	if c := serve(h, "POST", "/s3cret/api/auth/change-password", `{"current_password":"Corr3ct-horse-battery","new_password":"An0ther-long-pass"}`, tok).Code; c != 200 {
		t.Fatalf("change password: %d", c)
	}
	if c := serve(h, "GET", "/s3cret/api/auth/me", "", other).Code; c != 401 {
		t.Fatalf("other session after password change: %d", c)
	}
	if c := serve(h, "GET", "/s3cret/api/auth/me", "", tok).Code; c != 200 {
		t.Fatalf("own session after password change: %d", c)
	}
	sessionFrom(t, serve(h, "POST", "/s3cret/api/auth/login", `{"username":"admin","password":"An0ther-long-pass"}`, ""))

	// Logout ends the session.
	serve(h, "POST", "/s3cret/api/auth/logout", `{}`, tok)
	if c := serve(h, "GET", "/s3cret/api/auth/me", "", tok).Code; c != 401 {
		t.Fatalf("after logout: %d", c)
	}
}

func TestAddonLoginLimiter(t *testing.T) {
	_, h := newTestAddon(t, "Corr3ct-horse-battery")
	for i := 0; i < 5; i++ {
		serve(h, "POST", "/s3cret/api/auth/login", `{"username":"admin","password":"wrong-wrong-wrong"}`, "")
	}
	if c := serve(h, "POST", "/s3cret/api/auth/login", `{"username":"admin","password":"Corr3ct-horse-battery"}`, "").Code; c != http.StatusTooManyRequests {
		t.Fatalf("after 5 failures: %d, want 429", c)
	}
}

func TestAddonGeneratedPasswordKeptAcrossRestart(t *testing.T) {
	t.Setenv("NX_CLAIM_CODE", "claim-keep")
	t.Setenv("NX_OPT_ADMIN_PASSWORD", "")
	dir := t.TempDir()
	a, err := newJafarAddonServer(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	first := a.admin.rec.PasswordHash
	if first == "" {
		t.Fatal("no admin password created")
	}
	b, err := newJafarAddonServer(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if b.admin.rec.PasswordHash != first {
		t.Fatal("a restart replaced the admin password")
	}
}
