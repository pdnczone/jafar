package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Hashem SSO sessions must reach the /api/v1 panel API: admins can write,
// viewers can only read, and requests without a session are refused.
func TestAPISessionAcceptsHashemSSO(t *testing.T) {
	am := newAuthManager(t.TempDir(), ServerConfig{})
	now := time.Now()
	admin := am.createSSOSession("hashem-admin", "admin", now)
	viewer := am.createSSOSession("hashem-viewer", "viewer", now)
	h := requireAPISession(am, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	do := func(method, tok string) int {
		var body *strings.Reader = strings.NewReader("{}")
		req := httptest.NewRequest(method, "/api/v1/servers", body)
		req.Header.Set("Content-Type", "application/json")
		if tok != "" {
			req.AddCookie(&http.Cookie{Name: "jafar_session", Value: tok})
		}
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		return rr.Code
	}
	cases := []struct {
		method, tok string
		want        int
	}{
		{"GET", admin, 200},
		{"POST", admin, 200},
		{"GET", viewer, 200},
		{"POST", viewer, 403},
		{"GET", "", 401},
		{"GET", "not-a-session", 401},
	}
	for _, c := range cases {
		if got := do(c.method, c.tok); got != c.want {
			t.Errorf("%s with %q: got %d, want %d", c.method, c.tok, got, c.want)
		}
	}
}
