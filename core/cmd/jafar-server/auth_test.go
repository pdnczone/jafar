package main

import (
	"os"
	"testing"
	"time"
)

func TestAuthArgon2idLockoutFirstLoginAndTOTP(t *testing.T) {
	dir := t.TempDir()
	h, err := hashPasswordArgon2id("InitPass123!")
	if err != nil {
		t.Fatal(err)
	}
	if !verifyPasswordArgon2id("InitPass123!", h) {
		t.Fatal("argon2id verify failed for valid password")
	}
	if verifyPasswordArgon2id("WrongPass", h) {
		t.Fatal("argon2id verify accepted wrong password")
	}

	cfg := ServerConfig{
		Port:               34821,
		BasePath:           "abc123",
		Username:           "admin",
		PasswordHash:       h,
		MustChangePassword: true,
	}
	if err := saveServerConfig(dir, cfg); err != nil {
		t.Fatal(err)
	}
	am := newAuthManager(dir, cfg)
	now := time.Now()

	// 5 wrong logins trigger 429 lockout
	for i := 0; i < 5; i++ {
		_, _, status, err := am.login("admin", "bad", "", now)
		if err == nil {
			t.Fatal("expected login failure")
		}
		if i == 4 && status != 429 {
			t.Fatalf("expected 429 lockout on 5th failure, got %d", status)
		}
	}
	// Still locked even with right password
	if _, _, status, _ := am.login("admin", "InitPass123!", "", now.Add(time.Minute)); status != 429 {
		t.Fatalf("expected 429 during lockout, got %d", status)
	}

	// After 15m lockout expires, right password succeeds with must_change_password=true
	later := now.Add(16 * time.Minute)
	tok, ent, status, err := am.login("admin", "InitPass123!", "", later)
	if err != nil || status != 200 || !ent.MustChangePassword {
		t.Fatalf("unexpected login result: status=%d mustChange=%v err=%v", status, ent.MustChangePassword, err)
	}

	// Change password clears must_change_password
	if err := am.changePassword(tok, "InitPass123!", "NewStrongPass99!"); err != nil {
		t.Fatalf("changePassword failed: %v", err)
	}
	ent2, ok := am.getSession(tok, later)
	if !ok || ent2.MustChangePassword {
		t.Fatalf("expected must_change_password cleared: ok=%v ent=%+v", ok, ent2)
	}

	// TOTP 2FA check
	sec := generateTOTPSecret()
	code, err := totpCodeAt(sec, later)
	if err != nil || len(code) != 6 {
		t.Fatalf("totpCodeAt failed: %q %v", code, err)
	}
	if !verifyTOTP(sec, code, later) {
		t.Fatal("verifyTOTP rejected valid code")
	}
	if verifyTOTP(sec, "000000", later) && code != "000000" {
		t.Fatal("verifyTOTP accepted wrong code")
	}

	// Self-signed TLS cert generation
	certPath, keyPath, err := ensureSelfSignedCert(dir)
	if err != nil {
		t.Fatalf("ensureSelfSignedCert failed: %v", err)
	}
	if _, err := os.Stat(certPath); err != nil {
		t.Fatalf("cert missing: %v", err)
	}
	if _, err := os.Stat(keyPath); err != nil {
		t.Fatalf("key missing: %v", err)
	}
}

func TestTOTPSetupDoesNotReplaceActiveSecret(t *testing.T) {
	dir := t.TempDir()
	h, _ := hashPasswordArgon2id("Passw0rd!!")
	am := newAuthManager(dir, ServerConfig{Username: "admin", PasswordHash: h})
	now := time.Now()

	first := am.beginTOTPSetup()
	code, _ := totpCodeAt(first, now)
	if err := am.enableTOTP(code, now); err != nil {
		t.Fatalf("enable: %v", err)
	}
	if !am.totpEnabled() {
		t.Fatal("expected 2FA enabled")
	}

	// Starting a second setup must not lock the admin out of the first secret.
	second := am.beginTOTPSetup()
	if am.cfg.TOTPSecret != first {
		t.Fatal("active secret replaced before confirmation")
	}
	if err := am.enableTOTP("000000", now); err == nil && second != "" {
		if c, _ := totpCodeAt(second, now); c != "000000" {
			t.Fatal("enable accepted a wrong code")
		}
	}

	if err := am.disableTOTP("wrong"); err == nil {
		t.Fatal("disable accepted a wrong password")
	}
	if err := am.disableTOTP("Passw0rd!!"); err != nil {
		t.Fatalf("disable: %v", err)
	}
	if am.totpEnabled() {
		t.Fatal("expected 2FA disabled")
	}
}

func TestChangePasswordSignsOutOtherSessions(t *testing.T) {
	dir := t.TempDir()
	h, _ := hashPasswordArgon2id("Passw0rd!!")
	am := newAuthManager(dir, ServerConfig{Username: "admin", PasswordHash: h})
	now := time.Now()
	a, _, _, err := am.login("admin", "Passw0rd!!", "", now)
	if err != nil {
		t.Fatal(err)
	}
	b, _, _, _ := am.login("admin", "Passw0rd!!", "", now)
	if err := am.changePassword(a, "Passw0rd!!", "N3wPassw0rd!!"); err != nil {
		t.Fatal(err)
	}
	if _, ok := am.getSession(a, now); !ok {
		t.Fatal("current session should stay")
	}
	if _, ok := am.getSession(b, now); ok {
		t.Fatal("other session should be signed out")
	}
}
