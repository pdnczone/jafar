package webapi

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"net"
	"strconv"
	"testing"

	"golang.org/x/crypto/ssh"
)

// testSSHServer accepts password "right" or the given client key and
// answers `uname -m` with x86_64.
func testSSHServer(t *testing.T, clientKey ssh.PublicKey) (host string, port int, fingerprint string) {
	t.Helper()
	_, hostPriv, _ := ed25519.GenerateKey(rand.Reader)
	hostSigner, _ := ssh.NewSignerFromKey(hostPriv)
	cfg := &ssh.ServerConfig{
		PasswordCallback: func(_ ssh.ConnMetadata, pw []byte) (*ssh.Permissions, error) {
			if string(pw) == "right" {
				return nil, nil
			}
			return nil, ssh.ErrNoAuth
		},
		PublicKeyCallback: func(_ ssh.ConnMetadata, k ssh.PublicKey) (*ssh.Permissions, error) {
			if clientKey != nil && string(k.Marshal()) == string(clientKey.Marshal()) {
				return nil, nil
			}
			return nil, ssh.ErrNoAuth
		},
	}
	cfg.AddHostKey(hostSigner)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	go func() {
		for {
			nc, err := ln.Accept()
			if err != nil {
				return
			}
			go func(nc net.Conn) {
				_, chans, reqs, err := ssh.NewServerConn(nc, cfg)
				if err != nil {
					return
				}
				go ssh.DiscardRequests(reqs)
				for nch := range chans {
					ch, creqs, err := nch.Accept()
					if err != nil {
						continue
					}
					go func() {
						for req := range creqs {
							if req.Type == "exec" {
								_ = req.Reply(true, nil)
								_, _ = ch.Write([]byte("x86_64\n"))
								_, _ = ch.SendRequest("exit-status", false, ssh.Marshal(struct{ C uint32 }{0}))
								ch.Close()
								return
							}
							_ = req.Reply(false, nil)
						}
					}()
				}
			}(nc)
		}
	}()
	addr := ln.Addr().(*net.TCPAddr)
	return "127.0.0.1", addr.Port, ssh.FingerprintSHA256(hostSigner.PublicKey())
}

func TestSSHTofuAndPasswordAuth(t *testing.T) {
	host, port, fp := testSSHServer(t, nil)
	a := newTestApp(t)
	ctx := context.Background()
	sv := Server{Host: host, Port: port, Username: "root", AuthType: "password"}

	// 1. Unknown host key -> TOFU challenge with the real fingerprint.
	resp, _ := a.testWithCreds(ctx, sv, false, sshCreds{Secret: "right"})
	if resp.Status != "tofu_challenge" || resp.Fingerprint == nil || *resp.Fingerprint != fp {
		t.Fatalf("want tofu_challenge with %s, got %+v", fp, resp)
	}
	// 2. Trusted + wrong password.
	resp, _ = a.testWithCreds(ctx, sv, true, sshCreds{Secret: "wrong"})
	if resp.Status != "error" || resp.ErrorCode == nil || *resp.ErrorCode != "wrong_password" {
		t.Fatalf("want wrong_password, got %+v", resp)
	}
	// 3. Trusted + right password -> ok, arch reported, new pin returned.
	resp, tofu := a.testWithCreds(ctx, sv, true, sshCreds{Secret: "right"})
	if resp.Status != "ok" || resp.RemoteArch == nil || *resp.RemoteArch != "x86_64" || tofu == nil || tofu.fingerprint != fp {
		t.Fatalf("want ok, got %+v %+v", resp, tofu)
	}
	// 4. Pinned fingerprint matches -> ok without trusting.
	sv.HostKeyFingerprint = strp(fp)
	if resp, _ := a.testWithCreds(ctx, sv, false, sshCreds{Secret: "right"}); resp.Status != "ok" {
		t.Fatalf("pinned key: %+v", resp)
	}
	// 5. Pin differs -> host_key_changed, never connects.
	sv.HostKeyFingerprint = strp("SHA256:somethingelse")
	resp, _ = a.testWithCreds(ctx, sv, true, sshCreds{Secret: "right"})
	if resp.Status != "host_key_changed" || resp.ExpectedFingerprint == nil {
		t.Fatalf("want host_key_changed, got %+v", resp)
	}
}

func TestSSHInlineKeyAuth(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	sshPub, _ := ssh.NewPublicKey(pub)
	host, port, fp := testSSHServer(t, sshPub)
	block, err := ssh.MarshalPrivateKey(priv, "")
	if err != nil {
		t.Fatal(err)
	}
	pemKey := string(pem.EncodeToMemory(block))
	a := newTestApp(t)
	sv := Server{Host: host, Port: port, Username: "root", AuthType: "key", HostKeyFingerprint: strp(fp)}
	if resp, _ := a.testWithCreds(context.Background(), sv, false, sshCreds{InlineKey: pemKey}); resp.Status != "ok" {
		t.Fatalf("key auth: %+v", resp)
	}
	// A public key pasted by mistake gets a clear code.
	resp, _ := a.testWithCreds(context.Background(), sv, false, sshCreds{InlineKey: string(ssh.MarshalAuthorizedKey(sshPub))})
	if resp.ErrorCode == nil || *resp.ErrorCode != "public_key_selected" {
		t.Fatalf("want public_key_selected, got %+v", resp)
	}
	// Encrypted key without passphrase.
	enc, _ := ssh.MarshalPrivateKeyWithPassphrase(priv, "", []byte("pass"))
	resp, _ = a.testWithCreds(context.Background(), sv, false, sshCreds{InlineKey: string(pem.EncodeToMemory(enc))})
	if resp.ErrorCode == nil || *resp.ErrorCode != "key_needs_passphrase" {
		t.Fatalf("want key_needs_passphrase, got %+v", resp)
	}
	resp, _ = a.testWithCreds(context.Background(), sv, false, sshCreds{InlineKey: string(pem.EncodeToMemory(enc)), Secret: "nope"})
	if resp.ErrorCode == nil || *resp.ErrorCode != "wrong_passphrase" {
		t.Fatalf("want wrong_passphrase, got %+v", resp)
	}
	resp, _ = a.testWithCreds(context.Background(), sv, false, sshCreds{InlineKey: string(pem.EncodeToMemory(enc)), Secret: "pass"})
	if resp.Status != "ok" {
		t.Fatalf("encrypted key with passphrase: %+v", resp)
	}
}

func TestSSHReachErrors(t *testing.T) {
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()
	a := newTestApp(t)
	resp, _ := a.testWithCreds(context.Background(), Server{Host: "127.0.0.1", Port: port, Username: "x", AuthType: "password"}, true, sshCreds{})
	if resp.ErrorCode == nil || *resp.ErrorCode != "port_closed" {
		t.Fatalf("want port_closed, got %+v", resp)
	}
	// Something that is not SSH.
	ln2, _ := net.Listen("tcp", "127.0.0.1:0")
	defer ln2.Close()
	go func() {
		c, err := ln2.Accept()
		if err == nil {
			_, _ = c.Write([]byte("HTTP/1.1 400 Bad Request\r\n\r\n"))
			c.Close()
		}
	}()
	p2 := ln2.Addr().(*net.TCPAddr).Port
	resp, _ = a.testWithCreds(context.Background(), Server{Host: "127.0.0.1", Port: p2, Username: "x", AuthType: "password"}, true, sshCreds{})
	if resp.ErrorCode == nil || (*resp.ErrorCode != "not_ssh" && *resp.ErrorCode != "ssh_handshake_failed") {
		t.Fatalf("want not_ssh, got %+v", resp)
	}
	_ = strconv.Itoa
}
