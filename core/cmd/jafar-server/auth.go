package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/subtle"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"
)

const (
	jafarVersion   = "1.2.0"
	maxFailedLogin = 5
	lockoutDur     = 15 * time.Minute
	sessionTTL     = 12 * time.Hour
)

type ServerConfig struct {
	Port               int    `json:"port"`
	BasePath           string `json:"base_path"`
	Username           string `json:"username"`
	PasswordHash       string `json:"password_hash"`
	MustChangePassword bool   `json:"must_change_password"`
	TOTPEnabled        bool   `json:"totp_enabled"`
	TOTPSecret         string `json:"totp_secret,omitempty"`
	Domain             string `json:"domain,omitempty"`
}

type sessionEntry struct {
	Username           string
	Role               string // "admin" | "viewer"
	MustChangePassword bool
	ExpiresAt          time.Time
	ViaHashemSSO       bool
}

type authManager struct {
	mu          sync.Mutex
	dataDir     string
	cfg         ServerConfig
	sessions    map[string]sessionEntry
	failedCount int
	lockedUntil time.Time
	// pendingTOTP holds a freshly generated secret until the admin proves it
	// works with a valid code; the active secret is never replaced before that.
	pendingTOTP string
}

func configPath(dataDir string) string {
	return filepath.Join(dataDir, "config.json")
}

func hashPasswordArgon2id(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hash := argon2.IDKey([]byte(password), salt, 3, 64*1024, 4, 32)
	return fmt.Sprintf("$argon2id$v=19$m=65536,t=3,p=4$%s$%s",
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(hash),
	), nil
}

func verifyPasswordArgon2id(password, encoded string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, 3, 64*1024, 4, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

func generateTOTPSecret() string {
	b := make([]byte, 20)
	_, _ = rand.Read(b)
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b)
}

func totpCodeAt(secret string, t time.Time) (string, error) {
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(strings.ToUpper(strings.TrimSpace(secret)))
	if err != nil {
		return "", err
	}
	counter := uint64(t.Unix() / 30)
	var buf [8]byte
	binary.BigEndian.PutUint64(buf[:], counter)
	mac := hmac.New(sha1.New, key)
	mac.Write(buf[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	code := (uint32(sum[offset]&0x7f) << 24) |
		(uint32(sum[offset+1]) << 16) |
		(uint32(sum[offset+2]) << 8) |
		uint32(sum[offset+3])
	return fmt.Sprintf("%06d", code%1000000), nil
}

func verifyTOTP(secret, code string, now time.Time) bool {
	code = strings.TrimSpace(code)
	if len(code) != 6 {
		return false
	}
	for _, skew := range []time.Duration{-30 * time.Second, 0, 30 * time.Second} {
		want, err := totpCodeAt(secret, now.Add(skew))
		if err == nil && subtle.ConstantTimeCompare([]byte(want), []byte(code)) == 1 {
			return true
		}
	}
	return false
}

func loadServerConfig(dataDir string) (ServerConfig, error) {
	var cfg ServerConfig
	b, err := os.ReadFile(configPath(dataDir))
	if err != nil {
		return cfg, err
	}
	if err := json.Unmarshal(b, &cfg); err != nil {
		return cfg, err
	}
	return cfg, nil
}

func saveServerConfig(dataDir string, cfg ServerConfig) error {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp := configPath(dataDir) + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, configPath(dataDir))
}

func newAuthManager(dataDir string, cfg ServerConfig) *authManager {
	return &authManager{
		dataDir:  dataDir,
		cfg:      cfg,
		sessions: make(map[string]sessionEntry),
	}
}

func randomTokenHex(nBytes int) string {
	b := make([]byte, nBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (a *authManager) login(username, password, totp string, now time.Time) (string, sessionEntry, int, error) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if now.Before(a.lockedUntil) {
		rem := int(a.lockedUntil.Sub(now).Seconds())
		return "", sessionEntry{}, 429, fmt.Errorf("too many failed logins; locked for %ds", rem)
	}

	userOK := subtle.ConstantTimeCompare([]byte(strings.TrimSpace(username)), []byte(a.cfg.Username)) == 1
	passOK := verifyPasswordArgon2id(password, a.cfg.PasswordHash)
	if !userOK || !passOK {
		a.failedCount++
		if a.failedCount >= maxFailedLogin {
			a.lockedUntil = now.Add(lockoutDur)
			a.failedCount = 0
			return "", sessionEntry{}, 429, errors.New("too many failed logins; account locked for 15 minutes")
		}
		return "", sessionEntry{}, 401, errors.New("invalid username or password")
	}

	if a.cfg.TOTPEnabled && a.cfg.TOTPSecret != "" {
		if strings.TrimSpace(totp) == "" {
			return "", sessionEntry{}, 401, errors.New("totp_required")
		}
		if !verifyTOTP(a.cfg.TOTPSecret, totp, now) {
			a.failedCount++
			if a.failedCount >= maxFailedLogin {
				a.lockedUntil = now.Add(lockoutDur)
				a.failedCount = 0
				return "", sessionEntry{}, 429, errors.New("too many failed logins; account locked for 15 minutes")
			}
			return "", sessionEntry{}, 401, errors.New("invalid 2FA code")
		}
	}

	a.failedCount = 0
	tok := randomTokenHex(32)
	ent := sessionEntry{
		Username:           a.cfg.Username,
		Role:               "admin",
		MustChangePassword: a.cfg.MustChangePassword,
		ExpiresAt:          now.Add(sessionTTL),
	}
	a.sessions[tok] = ent
	return tok, ent, 200, nil
}

func (a *authManager) createSSOSession(sub, role string, now time.Time) string {
	a.mu.Lock()
	defer a.mu.Unlock()
	tok := randomTokenHex(32)
	a.sessions[tok] = sessionEntry{
		Username:     sub,
		Role:         role,
		ExpiresAt:    now.Add(2 * time.Hour),
		ViaHashemSSO: true,
	}
	return tok
}

func (a *authManager) getSession(tok string, now time.Time) (sessionEntry, bool) {
	if tok == "" {
		return sessionEntry{}, false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	ent, ok := a.sessions[tok]
	if !ok || now.After(ent.ExpiresAt) {
		delete(a.sessions, tok)
		return sessionEntry{}, false
	}
	return ent, true
}

func (a *authManager) logout(tok string) {
	a.mu.Lock()
	delete(a.sessions, tok)
	a.mu.Unlock()
}

func (a *authManager) changePassword(tok, currentPass, newPass string) error {
	if len(newPass) < 8 {
		return errors.New("new password must be at least 8 characters")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if !verifyPasswordArgon2id(currentPass, a.cfg.PasswordHash) {
		return errors.New("current password is incorrect")
	}
	h, err := hashPasswordArgon2id(newPass)
	if err != nil {
		return err
	}
	a.cfg.PasswordHash = h
	a.cfg.MustChangePassword = false
	if err := saveServerConfig(a.dataDir, a.cfg); err != nil {
		return err
	}
	// Sign out every other session: a password change must lock out anyone
	// who was using the old password.
	for k := range a.sessions {
		if k != tok {
			delete(a.sessions, k)
		}
	}
	if ent, ok := a.sessions[tok]; ok {
		ent.MustChangePassword = false
		a.sessions[tok] = ent
	}
	return nil
}

// beginTOTPSetup creates a new pending secret. The active secret (if any)
// keeps working until enableTOTP confirms the new one.
func (a *authManager) beginTOTPSetup() string {
	sec := generateTOTPSecret()
	a.mu.Lock()
	a.pendingTOTP = sec
	a.mu.Unlock()
	return sec
}

// enableTOTP promotes the pending secret once a valid code for it is given.
func (a *authManager) enableTOTP(code string, now time.Time) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.pendingTOTP == "" {
		return errors.New("start 2FA setup first")
	}
	if !verifyTOTP(a.pendingTOTP, code, now) {
		return errors.New("invalid 2FA code")
	}
	prevSecret, prevEnabled := a.cfg.TOTPSecret, a.cfg.TOTPEnabled
	a.cfg.TOTPSecret = a.pendingTOTP
	a.cfg.TOTPEnabled = true
	if err := saveServerConfig(a.dataDir, a.cfg); err != nil {
		a.cfg.TOTPSecret, a.cfg.TOTPEnabled = prevSecret, prevEnabled
		return err
	}
	a.pendingTOTP = ""
	return nil
}

// disableTOTP turns 2FA off after re-checking the account password.
func (a *authManager) disableTOTP(password string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !verifyPasswordArgon2id(password, a.cfg.PasswordHash) {
		return errors.New("password is incorrect")
	}
	prevSecret, prevEnabled := a.cfg.TOTPSecret, a.cfg.TOTPEnabled
	a.cfg.TOTPEnabled = false
	a.cfg.TOTPSecret = ""
	if err := saveServerConfig(a.dataDir, a.cfg); err != nil {
		a.cfg.TOTPSecret, a.cfg.TOTPEnabled = prevSecret, prevEnabled
		return err
	}
	a.pendingTOTP = ""
	return nil
}

func (a *authManager) totpEnabled() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.cfg.TOTPEnabled && a.cfg.TOTPSecret != ""
}

// ensureSelfSignedCert generates a local ECDSA P-256 self-signed cert in <dataDir>/tls/.
func ensureSelfSignedCert(dataDir string) (string, string, error) {
	tlsDir := filepath.Join(dataDir, "tls")
	certPath := filepath.Join(tlsDir, "server.crt")
	keyPath := filepath.Join(tlsDir, "server.key")
	if _, err1 := os.Stat(certPath); err1 == nil {
		if _, err2 := os.Stat(keyPath); err2 == nil {
			return certPath, keyPath, nil
		}
	}
	if err := os.MkdirAll(tlsDir, 0700); err != nil {
		return "", "", err
	}
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return "", "", err
	}
	serial, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	ips := []net.IP{net.ParseIP("127.0.0.1"), net.ParseIP("::1")}
	if addrs, err := net.InterfaceAddrs(); err == nil {
		for _, a := range addrs {
			if ipnet, ok := a.(*net.IPNet); ok && !ipnet.IP.IsLoopback() {
				ips = append(ips, ipnet.IP)
			}
		}
	}
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: "Jafar Server"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(825 * 24 * time.Hour),
		KeyUsage:     x509.KeyUsageKeyEncipherment | x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:  ips,
		DNSNames:     []string{"localhost"},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		return "", "", err
	}
	keyDER, err := x509.MarshalECPrivateKey(priv)
	if err != nil {
		return "", "", err
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})
	if err := os.WriteFile(certPath, certPEM, 0600); err != nil {
		return "", "", err
	}
	if err := os.WriteFile(keyPath, keyPEM, 0600); err != nil {
		return "", "", err
	}
	return certPath, keyPath, nil
}

func runSubcommand(args []string) (bool, int) {
	if len(args) == 0 {
		return false, 0
	}
	switch args[0] {
	case "--version", "-version", "version":
		fmt.Printf("jafar-server v%s\n", jafarVersion)
		return true, 0
	case "init-auth":
		dataDir, user, pass, pathStr, domain := "/var/opt/jafar", "admin", "", "", ""
		port := 34821
		for i := 1; i < len(args)-1; i++ {
			switch args[i] {
			case "--data-dir":
				dataDir = args[i+1]
			case "--user":
				user = args[i+1]
			case "--password":
				pass = args[i+1]
			case "--port":
				if p, err := strconv.Atoi(args[i+1]); err == nil && p > 0 {
					port = p
				}
			case "--path":
				pathStr = strings.Trim(args[i+1], "/")
			case "--domain":
				domain = strings.TrimSpace(args[i+1])
			}
		}
		if pass == "" {
			fmt.Fprintln(os.Stderr, "init-auth requires --password")
			return true, 1
		}
		h, err := hashPasswordArgon2id(pass)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return true, 1
		}
		cfg := ServerConfig{
			Port:               port,
			BasePath:           pathStr,
			Username:           user,
			PasswordHash:       h,
			MustChangePassword: true,
			Domain:             domain,
		}
		if err := saveServerConfig(dataDir, cfg); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return true, 1
		}
		return true, 0
	case "reset-password":
		dataDir, pass := "/var/opt/jafar", ""
		for i := 1; i < len(args)-1; i++ {
			switch args[i] {
			case "--data-dir":
				dataDir = args[i+1]
			case "--password":
				pass = args[i+1]
			}
		}
		if len(pass) < 8 {
			fmt.Fprintln(os.Stderr, "password must be at least 8 characters")
			return true, 1
		}
		cfg, err := loadServerConfig(dataDir)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return true, 1
		}
		h, err := hashPasswordArgon2id(pass)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return true, 1
		}
		cfg.PasswordHash = h
		cfg.MustChangePassword = false
		if err := saveServerConfig(dataDir, cfg); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return true, 1
		}
		fmt.Println("Password updated.")
		return true, 0
	case "set-config":
		dataDir, key, val := "/var/opt/jafar", "", ""
		for i := 1; i < len(args)-1; i++ {
			switch args[i] {
			case "--data-dir":
				dataDir = args[i+1]
			case "--key":
				key = args[i+1]
			case "--value":
				val = args[i+1]
			}
		}
		cfg, err := loadServerConfig(dataDir)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return true, 1
		}
		switch key {
		case "port":
			p, err := strconv.Atoi(val)
			if err != nil || p < 1 || p > 65535 {
				fmt.Fprintln(os.Stderr, "invalid port")
				return true, 1
			}
			cfg.Port = p
		case "path":
			cfg.BasePath = strings.Trim(val, "/")
		case "user":
			if strings.TrimSpace(val) == "" {
				fmt.Fprintln(os.Stderr, "invalid user")
				return true, 1
			}
			cfg.Username = strings.TrimSpace(val)
		case "domain":
			cfg.Domain = strings.TrimSpace(val)
		default:
			fmt.Fprintf(os.Stderr, "unknown key %q (use port, path, user, domain)\n", key)
			return true, 1
		}
		if err := saveServerConfig(dataDir, cfg); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return true, 1
		}
		fmt.Printf("Updated %s.\n", key)
		return true, 0
	}
	return false, 0
}
