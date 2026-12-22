package webapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

// fakeHashem answers the way Hashem's auth.go does.
func fakeHashem(t *testing.T) (*httptest.Server, *string) {
	t.Helper()
	session := "s1"
	deny := func(w http.ResponseWriter, status int, code string) {
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"error_code": code, "error": "refused", "hint": "try again"})
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /base/api/login", func(w http.ResponseWriter, r *http.Request) {
		var in map[string]string
		_ = json.NewDecoder(r.Body).Decode(&in)
		switch {
		case in["username"] != "admin" || in["password"] != "right":
			deny(w, 401, "E-AUTH-02")
		case in["code"] == "":
			deny(w, 403, "E-AUTH-09")
		case in["code"] != "123456":
			deny(w, 400, "E-AUTH-11")
		default:
			http.SetCookie(w, &http.Cookie{Name: "gre_session", Value: session})
			_, _ = w.Write([]byte(`{"csrf_token":"csrf1"}`))
		}
	})
	mux.HandleFunc("/base/api/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/base/api/nv/old/") {
			deny(w, 401, "E-AUTH-06")
			return
		}
		if c, err := r.Cookie("gre_session"); err != nil || c.Value != session {
			deny(w, 401, "E-AUTH-06")
			return
		}
		if r.Method == http.MethodPost && r.Header.Get("X-CSRF-Token") != "csrf1" {
			deny(w, 403, "E-AUTH-05")
			return
		}
		_, _ = w.Write([]byte(`{"path":"` + r.URL.RequestURI() + `"}`))
	})
	srv := httptest.NewTLSServer(mux)
	t.Cleanup(srv.Close)
	return srv, &session
}

func signedIn(t *testing.T, srv *httptest.Server, dir string) *hashemLink {
	t.Helper()
	l := openHashemLink(dir)
	in := hashemLoginInput{PanelURL: srv.URL + "/base/", Username: "admin", Password: "right", Code: "123456"}
	first := l.login(context.Background(), in)
	if first.Status != "confirm_cert" || first.CertFingerprint == "" || l.connection() != nil {
		t.Fatalf("an unknown certificate must be confirmed first: %+v", first)
	}
	in.TrustCertFp = first.CertFingerprint
	if got := l.login(context.Background(), in); got.Status != "connected" {
		t.Fatalf("login: %+v", got)
	}
	return l
}

func TestHashemLogin(t *testing.T) {
	srv, _ := fakeHashem(t)
	dir := t.TempDir()
	l := signedIn(t, srv, dir)
	fp := l.connection().CertFingerprint

	raw, err := os.ReadFile(l.path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "right") {
		t.Error("the password was saved")
	}
	if st, _ := os.Stat(l.path); st.Mode().Perm() != 0o600 {
		t.Errorf("mode %v", st.Mode().Perm())
	}
	if again := openHashemLink(dir).connection(); again == nil || again.Status != hashemConnected {
		t.Errorf("the link was lost on restart: %+v", again)
	}

	for want, in := range map[string]hashemLoginInput{
		"E-AUTH-02":        {PanelURL: srv.URL + "/base", Username: "admin", Password: "wrong"},
		"E-AUTH-09":        {PanelURL: srv.URL + "/base", Username: "admin", Password: "right"},
		"E-AUTH-11":        {PanelURL: srv.URL + "/base", Username: "admin", Password: "right", Code: "1"},
		"not_hashem":       {PanelURL: srv.URL + "/other", Username: "admin", Password: "right"},
		"http_not_allowed": {PanelURL: "http://192.0.2.1/base"},
		"invalid_url":      {PanelURL: "panel"},
		"unreachable":      {PanelURL: "https://127.0.0.1:1/base"},
	} {
		in.TrustCertFp = fp
		if got := l.login(context.Background(), in); got.Status != "error" || got.ErrorCode != want {
			t.Errorf("%s: %+v", want, got)
		}
	}
}

func TestHashemRequest(t *testing.T) {
	srv, session := fakeHashem(t)
	l := signedIn(t, srv, t.TempDir())
	ctx := context.Background()

	if raw, err := l.request(ctx, "GET", "/api/nodes?view=tunnels", nil); err != nil || !strings.Contains(string(raw), "/base/api/nodes?view=tunnels") {
		t.Fatalf("GET: %s %v", raw, err)
	}
	if _, err := l.request(ctx, "POST", "/api/xray", json.RawMessage(`{"action":"x"}`)); err != nil {
		t.Fatalf("POST: %v", err)
	}
	for _, p := range []string{"/login", "/api/../x", "https://example.com/api/", "/api/x y"} {
		if _, err := l.request(ctx, "GET", p, nil); err == nil {
			t.Errorf("%q was allowed", p)
		}
	}
	if _, err := l.request(ctx, "DELETE", "/api/xray", nil); err == nil {
		t.Error("DELETE was allowed")
	}

	// A stale server token is not the end of the sign-in; a refused session is.
	if _, err := l.request(ctx, "GET", "/api/nv/old/xray", nil); err == nil || !strings.HasPrefix(err.Error(), "E-AUTH-06: ") {
		t.Errorf("stale token: %v", err)
	}
	if l.connection().Status != hashemConnected {
		t.Error("a stale server token ended the sign-in")
	}
	*session = "s2"
	if _, err := l.request(ctx, "GET", "/api/nodes", nil); err == nil || err.Error() != "SESSION_ENDED" {
		t.Errorf("ended session: %v", err)
	}
	if c := l.connection(); c.Status != hashemDisconnected || c.PanelURL == "" {
		t.Errorf("%+v", c)
	}
}

func TestHashemCertChange(t *testing.T) {
	srv, _ := fakeHashem(t)
	l := signedIn(t, srv, t.TempDir())
	ctx := context.Background()
	real := l.st.CertFingerprint
	l.st.CertFingerprint = "SHA256:00" // as if the panel had shown another one before

	for range 2 {
		if _, err := l.request(ctx, "GET", "/api/nodes", nil); err == nil || err.Error() != "CERT_CHANGED" {
			t.Fatalf("got %v", err)
		}
	}
	if c := l.connection(); c.Status != hashemCertChanged || c.NewCertFingerprint != real {
		t.Fatalf("%+v", c)
	}
	if _, err := l.trustNewCert("SHA256:11"); err == nil {
		t.Error("a certificate the panel never showed was trusted")
	}
	if _, err := l.trustNewCert(real); err != nil {
		t.Fatal(err)
	}
	if _, err := l.request(ctx, "GET", "/api/nodes", nil); err != nil {
		t.Errorf("after trusting: %v", err)
	}
	if err := l.disconnect(ctx); err != nil || l.connection() != nil {
		t.Errorf("disconnect: %v", err)
	}
	if _, err := os.Stat(l.path); !os.IsNotExist(err) {
		t.Error("the saved session is still there")
	}
}
