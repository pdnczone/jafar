package webapi

// The link to a Hashem panel: Jafar signs in the way a browser does (user name,
// password and, when it is on, the second factor) and keeps only the session,
// never the password. Nothing has to be installed or enabled in Hashem. The
// desktop app does the same in src-tauri/src/hashem.rs; what is asked of
// Hashem is decided in src/lib/hashem.ts.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	hashemConnected    = "connected"
	hashemDisconnected = "disconnected"
	hashemCertChanged  = "cert_changed"

	hashemTrustPin   = "pin"            // exactly this certificate
	hashemTrustCA    = "webpki"         // a certificate browsers accept
	hashemTrustLocal = "localhost_http" // plain HTTP to this machine

	hashemReadTimeout  = 30 * time.Second
	hashemWriteTimeout = 3 * time.Minute // a changed tunnel restarts before Hashem answers
	hashemBodyMax      = 8 << 20
)

// HashemConnection is what the UI sees; it holds no secret.
type HashemConnection struct {
	Status             string `json:"status"`
	PanelURL           string `json:"panelUrl"`
	Username           string `json:"username"`
	CertFingerprint    string `json:"certFingerprint"`
	NewCertFingerprint string `json:"newCertFingerprint,omitempty"`
	TrustMode          string `json:"trustMode"`
	LastSync           int64  `json:"lastSync"`
}

type hashemState struct {
	HashemConnection
	Session string `json:"session"`
	CSRF    string `json:"csrf"`
}

type hashemLoginInput struct {
	PanelURL    string `json:"panelUrl"`
	Username    string `json:"username"`
	Password    string `json:"password"`
	Code        string `json:"code"`
	TrustCertFp string `json:"trustCertFp"`
}

type hashemLoginResult struct {
	Status          string            `json:"status"` // connected | confirm_cert | error
	CertFingerprint string            `json:"certFingerprint,omitempty"`
	ErrorCode       string            `json:"errorCode,omitempty"`
	Message         string            `json:"message,omitempty"`
	Connection      *HashemConnection `json:"connection,omitempty"`
}

type hashemLink struct {
	mu   sync.Mutex
	path string
	st   *hashemState
}

func openHashemLink(dataDir string) *hashemLink {
	l := &hashemLink{path: filepath.Join(dataDir, "hashem-link.json")}
	if raw, err := os.ReadFile(l.path); err == nil {
		var st hashemState
		if json.Unmarshal(raw, &st) == nil && st.PanelURL != "" {
			l.st = &st
		}
	}
	return l
}

func (l *hashemLink) saveLocked() error {
	raw, err := json.Marshal(l.st)
	if err != nil {
		return err
	}
	tmp := l.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, l.path)
}

func (l *hashemLink) connection() *HashemConnection {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.st == nil {
		return nil
	}
	c := l.st.HashemConnection
	return &c
}

func (l *hashemLink) snapshot() (hashemState, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.st == nil {
		return hashemState{}, false
	}
	return *l.st, true
}

// update changes the link that session belongs to; a link replaced in the
// meantime is left alone.
func (l *hashemLink) update(session string, f func(*hashemState)) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.st != nil && l.st.Session == session {
		f(l.st)
		_ = l.saveLocked()
	}
}

func certFingerprint(der []byte) string {
	sum := sha256.Sum256(der)
	parts := make([]string, len(sum))
	for i, b := range sum {
		parts[i] = fmt.Sprintf("%02X", b)
	}
	return "SHA256:" + strings.Join(parts, ":")
}

type certMismatch struct{ got string }

func (e *certMismatch) Error() string { return "the panel's certificate changed" }

func hashemClient(trust, fingerprint string) *http.Client {
	tr := &http.Transport{DisableKeepAlives: true}
	if trust == hashemTrustPin {
		tr.TLSClientConfig = &tls.Config{
			InsecureSkipVerify: true, // replaced by the exact match below
			VerifyConnection: func(cs tls.ConnectionState) error {
				if len(cs.PeerCertificates) == 0 {
					return errors.New("the panel sent no certificate")
				}
				if got := certFingerprint(cs.PeerCertificates[0].Raw); got != fingerprint {
					return &certMismatch{got}
				}
				return nil
			},
		}
	}
	return &http.Client{
		Transport: tr,
		// A redirect would carry the password or the session somewhere else.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// probeHashemCert reads the certificate before anything secret is sent.
func probeHashemCert(ctx context.Context, u *url.URL) (fingerprint string, trusted bool, err error) {
	port := u.Port()
	if port == "" {
		port = "443"
	}
	d := &tls.Dialer{
		NetDialer: &net.Dialer{Timeout: 10 * time.Second},
		Config:    &tls.Config{InsecureSkipVerify: true, ServerName: u.Hostname()}, // only looked at here
	}
	c, err := d.DialContext(ctx, "tcp", net.JoinHostPort(u.Hostname(), port))
	if err != nil {
		return "", false, err
	}
	defer c.Close()
	certs := c.(*tls.Conn).ConnectionState().PeerCertificates
	if len(certs) == 0 {
		return "", false, errors.New("the panel sent no certificate")
	}
	pool := x509.NewCertPool()
	for _, x := range certs[1:] {
		pool.AddCert(x)
	}
	_, verr := certs[0].Verify(x509.VerifyOptions{DNSName: u.Hostname(), Intermediates: pool})
	return certFingerprint(certs[0].Raw), verr == nil, nil
}

func parseHashemURL(raw string) (*url.URL, string) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Hostname() == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return nil, "invalid_url"
	}
	if u.Scheme == "http" {
		if h := u.Hostname(); h != "localhost" && h != "127.0.0.1" && h != "::1" {
			return nil, "http_not_allowed"
		}
	}
	u.User, u.RawQuery, u.Fragment = nil, "", ""
	u.Path, u.RawPath = strings.TrimRight(u.Path, "/"), ""
	return u, ""
}

// hashemError is Hashem's own error, "CODE: message — hint".
func hashemError(status int, body []byte) (code, text string) {
	var e struct {
		Code  string `json:"error_code"`
		Error string `json:"error"`
		Hint  string `json:"hint"`
	}
	_ = json.Unmarshal(body, &e)
	if e.Error == "" {
		return "", fmt.Sprintf("HTTP %d", status)
	}
	text = e.Error
	if e.Hint != "" {
		text += " — " + e.Hint
	}
	if e.Code != "" {
		text = e.Code + ": " + text
	}
	return e.Code, text
}

func (l *hashemLink) login(ctx context.Context, in hashemLoginInput) hashemLoginResult {
	fail := func(code, msg string) hashemLoginResult {
		return hashemLoginResult{Status: "error", ErrorCode: code, Message: msg}
	}
	u, bad := parseHashemURL(in.PanelURL)
	if bad != "" {
		return fail(bad, "")
	}
	trust, fp := hashemTrustLocal, ""
	if u.Scheme == "https" {
		var trusted bool
		var err error
		if fp, trusted, err = probeHashemCert(ctx, u); err != nil {
			return fail("unreachable", err.Error())
		}
		switch {
		case trusted:
			trust = hashemTrustCA
		case strings.EqualFold(strings.TrimSpace(in.TrustCertFp), fp):
			trust = hashemTrustPin
		default:
			return hashemLoginResult{Status: "confirm_cert", CertFingerprint: fp}
		}
	}

	ctx, cancel := context.WithTimeout(ctx, hashemReadTimeout)
	defer cancel()
	body, _ := json.Marshal(map[string]string{"username": in.Username, "password": in.Password, "code": strings.TrimSpace(in.Code)})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u.String()+"/api/login", bytes.NewReader(body))
	if err != nil {
		return fail("invalid_url", err.Error())
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := hashemClient(trust, fp).Do(req)
	if err != nil {
		return fail("unreachable", err.Error())
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, hashemBodyMax))
	if resp.StatusCode != http.StatusOK {
		code, text := hashemError(resp.StatusCode, raw)
		if code == "" {
			return fail("not_hashem", text)
		}
		return fail(code, text)
	}
	var ok struct {
		CSRF string `json:"csrf_token"`
	}
	_ = json.Unmarshal(raw, &ok)
	session := ""
	for _, c := range resp.Cookies() {
		if c.Name == "gre_session" {
			session = c.Value
		}
	}
	if session == "" || ok.CSRF == "" {
		return fail("not_hashem", "")
	}

	st := &hashemState{
		HashemConnection: HashemConnection{Status: hashemConnected, PanelURL: u.String(), Username: in.Username,
			CertFingerprint: fp, TrustMode: trust, LastSync: time.Now().Unix()},
		Session: session, CSRF: ok.CSRF,
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.st = st
	if err := l.saveLocked(); err != nil {
		return fail("save_failed", err.Error())
	}
	conn := st.HashemConnection
	return hashemLoginResult{Status: hashemConnected, Connection: &conn}
}

func hashemPathOK(p string) bool {
	path, _, _ := strings.Cut(p, "?")
	return strings.HasPrefix(path, "/api/") && !strings.Contains(path, "..") && !strings.ContainsAny(p, "#\\ \r\n")
}

func (l *hashemLink) request(ctx context.Context, method, path string, body json.RawMessage) (json.RawMessage, error) {
	st, ok := l.snapshot()
	if !ok {
		return nil, errors.New("NOT_CONNECTED")
	}
	if st.Status == hashemCertChanged {
		return nil, errors.New("CERT_CHANGED")
	}
	if st.Status != hashemConnected {
		return nil, errors.New("SESSION_ENDED")
	}
	if method != http.MethodGet && method != http.MethodPost || !hashemPathOK(path) {
		return nil, errors.New("this request is not allowed")
	}
	timeout := hashemReadTimeout
	if method == http.MethodPost {
		timeout = hashemWriteTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	var rd io.Reader
	if len(body) > 0 && string(body) != "null" {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, st.PanelURL+path, rd)
	if err != nil {
		return nil, err
	}
	req.AddCookie(&http.Cookie{Name: "gre_session", Value: st.Session})
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-CSRF-Token", st.CSRF)
		req.Header.Set("X-User-Active", "1") // only the user starts these
	}
	resp, err := hashemClient(st.TrustMode, st.CertFingerprint).Do(req)
	if err != nil {
		var mm *certMismatch
		if errors.As(err, &mm) {
			l.update(st.Session, func(s *hashemState) { s.Status, s.NewCertFingerprint = hashemCertChanged, mm.got })
			return nil, errors.New("CERT_CHANGED")
		}
		return nil, fmt.Errorf("UNREACHABLE: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, hashemBodyMax))
	if err != nil {
		return nil, fmt.Errorf("UNREACHABLE: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		// /api/nv/ carries a token of its own: its 401 is not the login's end.
		if resp.StatusCode == http.StatusUnauthorized && !strings.HasPrefix(path, "/api/nv/") {
			l.update(st.Session, func(s *hashemState) { s.Status, s.Session, s.CSRF = hashemDisconnected, "", "" })
			return nil, errors.New("SESSION_ENDED")
		}
		_, text := hashemError(resp.StatusCode, raw)
		return nil, errors.New(text)
	}
	if !json.Valid(raw) {
		return nil, errors.New("the answer is not from a Hashem panel")
	}
	l.update(st.Session, func(s *hashemState) { s.LastSync = time.Now().Unix() })
	return raw, nil
}

// trustNewCert pins fingerprint, which must be the one the panel showed.
func (l *hashemLink) trustNewCert(fingerprint string) (*HashemConnection, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.st == nil || l.st.NewCertFingerprint == "" || l.st.NewCertFingerprint != fingerprint {
		return nil, errors.New("this is not the certificate the panel showed")
	}
	l.st.CertFingerprint, l.st.NewCertFingerprint, l.st.Status = fingerprint, "", hashemConnected
	if err := l.saveLocked(); err != nil {
		return nil, err
	}
	c := l.st.HashemConnection
	return &c, nil
}

func (l *hashemLink) disconnect(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	_, _ = l.request(ctx, http.MethodPost, "/api/logout", json.RawMessage("{}"))
	l.mu.Lock()
	defer l.mu.Unlock()
	l.st = nil
	if err := os.Remove(l.path); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

func (l *hashemLink) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /hashem", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, l.connection())
	})
	mux.HandleFunc("POST /hashem/login", func(w http.ResponseWriter, r *http.Request) {
		var in hashemLoginInput
		if err := decode(r, &in); err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, 200, l.login(r.Context(), in))
	})
	mux.HandleFunc("POST /hashem/request", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Method string          `json:"method"`
			Path   string          `json:"path"`
			Body   json.RawMessage `json:"body"`
		}
		if err := decode(r, &in); err != nil {
			writeErr(w, 400, err)
			return
		}
		// A change that was sent runs to its end even when the page is closed.
		res, err := l.request(context.WithoutCancel(r.Context()), in.Method, in.Path, in.Body)
		if err != nil {
			writeErr(w, 502, err)
			return
		}
		writeJSON(w, 200, res)
	})
	mux.HandleFunc("POST /hashem/trust", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Fingerprint string `json:"fingerprint"`
		}
		if err := decode(r, &in); err != nil {
			writeErr(w, 400, err)
			return
		}
		c, err := l.trustNewCert(in.Fingerprint)
		if err != nil {
			writeErr(w, 409, err)
			return
		}
		writeJSON(w, 200, c)
	})
	mux.HandleFunc("DELETE /hashem", func(w http.ResponseWriter, r *http.Request) {
		if err := l.disconnect(r.Context()); err != nil {
			writeErr(w, 500, err)
			return
		}
		noContent(w)
	})
}
