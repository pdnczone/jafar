package webapi

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/crypto/ssh"
)

// SSH behaviour mirrors src-tauri/src/ssh/mod.rs: exact reach errors, TOFU
// host-key pinning (SHA256 fingerprints), password / key / inline-key auth,
// and the probe deployed to ~/.sni-hunter/sni-probe with a checksum check.

const remoteProbeDir = "~/.sni-hunter"

func sshErr(stage, code, msg string) *SshTestResponse {
	return &SshTestResponse{Status: "error", FailedStage: strp(stage), ErrorCode: strp(code), Message: msg}
}

type tofuResult struct {
	kind        string // "", "matched", "new", "changed"
	fingerprint string
	algorithm   string
	expected    string
}

var errHostKeyNotTrusted = errors.New("host key not trusted")

func looksLikePublicKey(s string) bool {
	t := strings.TrimSpace(s)
	return strings.Contains(t, "PUBLIC KEY") ||
		strings.HasPrefix(t, "ssh-") || strings.HasPrefix(t, "ecdsa-sha2-") || strings.HasPrefix(t, "sk-")
}

func expandHome(p string) string {
	if strings.HasPrefix(p, "~/") {
		if h, err := os.UserHomeDir(); err == nil {
			return filepath.Join(h, p[2:])
		}
	}
	return p
}

// parseSigner turns a PEM (inline or from a file) into a signer, with the
// same error codes as the desktop app.
func parseSigner(pemBytes []byte, passphrase string) (ssh.Signer, *SshTestResponse) {
	if looksLikePublicKey(string(pemBytes)) && !strings.Contains(string(pemBytes), "PRIVATE KEY") {
		return nil, sshErr("auth", "public_key_selected", "This is a public key (.pub). Choose the private key file instead.")
	}
	signer, err := ssh.ParsePrivateKey(pemBytes)
	if err == nil {
		return signer, nil
	}
	var missing *ssh.PassphraseMissingError
	if errors.As(err, &missing) {
		if passphrase == "" {
			return nil, sshErr("auth", "key_needs_passphrase", "Key file needs a passphrase")
		}
		signer, err = ssh.ParsePrivateKeyWithPassphrase(pemBytes, []byte(passphrase))
		if err == nil {
			return signer, nil
		}
		if errors.Is(err, x509.IncorrectPasswordError) || strings.Contains(strings.ToLower(err.Error()), "password") ||
			strings.Contains(strings.ToLower(err.Error()), "passphrase") || strings.Contains(err.Error(), "decrypt") {
			return nil, sshErr("auth", "wrong_passphrase", "Wrong passphrase")
		}
	}
	return nil, sshErr("auth", "invalid_key", "Invalid SSH key: "+err.Error())
}

// sshCreds are the secrets used for one connection.
type sshCreds struct {
	Secret    string // password, or key passphrase for key auth
	InlineKey string
}

// dialSSH connects with reach -> handshake/TOFU -> auth, like connect_ssh_with_creds.
func dialSSH(ctx context.Context, sv Server, trustNewHost bool, creds sshCreds) (*ssh.Client, *tofuResult, *SshTestResponse) {
	addr := net.JoinHostPort(sv.Host, strconv.Itoa(sv.Port))

	// Stage 1: TCP reachability, with exact error codes.
	d := net.Dialer{Timeout: 8 * time.Second}
	conn, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		var ne net.Error
		switch {
		case errors.Is(err, syscall.ECONNREFUSED):
			return nil, nil, sshErr("reach", "port_closed", fmt.Sprintf("Port %d closed on %s", sv.Port, sv.Host))
		case errors.As(err, &ne) && ne.Timeout():
			return nil, nil, sshErr("reach", "host_timeout", fmt.Sprintf("Host not reachable (timeout) at %s", addr))
		default:
			return nil, nil, sshErr("reach", "host_unreachable", fmt.Sprintf("Host not reachable (%s): %v", sv.Host, err))
		}
	}

	// Credentials: a key problem is reported after the host-key check so a
	// first connection still shows the TOFU prompt.
	var auth []ssh.AuthMethod
	var keyErr *SshTestResponse
	if sv.AuthType == "key" {
		var pemBytes []byte
		if strings.TrimSpace(creds.InlineKey) != "" {
			pemBytes = []byte(strings.TrimSpace(creds.InlineKey))
		} else {
			kp := "~/.ssh/id_ed25519"
			if sv.KeyPath != nil && *sv.KeyPath != "" {
				kp = *sv.KeyPath
			}
			b, rerr := os.ReadFile(expandHome(kp))
			if rerr != nil {
				keyErr = sshErr("auth", "key_not_found", fmt.Sprintf("Key file not found or not readable on this server: %s (paste the key instead)", kp))
			}
			pemBytes = b
		}
		if keyErr == nil {
			signer, perr := parseSigner(pemBytes, creds.Secret)
			if perr != nil {
				keyErr = perr
			} else {
				auth = append(auth, ssh.PublicKeys(signer))
			}
		}
	} else {
		pwd := creds.Secret
		auth = append(auth, ssh.Password(pwd), ssh.KeyboardInteractive(
			func(_, _ string, questions []string, _ []bool) ([]string, error) {
				ans := make([]string, len(questions))
				for i := range ans {
					ans[i] = pwd
				}
				return ans, nil
			}))
	}

	tofu := &tofuResult{}
	cfg := &ssh.ClientConfig{
		User: sv.Username,
		Auth: auth,
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			fp := ssh.FingerprintSHA256(key)
			tofu.fingerprint, tofu.algorithm = fp, key.Type()
			switch {
			case sv.HostKeyFingerprint == nil || *sv.HostKeyFingerprint == "":
				tofu.kind = "new"
				if trustNewHost {
					return nil
				}
				return errHostKeyNotTrusted
			case *sv.HostKeyFingerprint == fp:
				tofu.kind = "matched"
				return nil
			default:
				tofu.kind, tofu.expected = "changed", *sv.HostKeyFingerprint
				return errHostKeyNotTrusted
			}
		},
		Timeout: 12 * time.Second,
	}
	_ = conn.SetDeadline(time.Now().Add(20 * time.Second))
	c, chans, reqs, err := ssh.NewClientConn(conn, addr, cfg)
	if err != nil {
		conn.Close()
		switch tofu.kind {
		case "new":
			if !trustNewHost {
				return nil, nil, &SshTestResponse{
					Status: "tofu_challenge", Fingerprint: strp(tofu.fingerprint), Algorithm: strp(tofu.algorithm),
					FailedStage: strp("tofu"), ErrorCode: strp("tofu_challenge"),
					Message: "First connection: verify and trust the SSH host key fingerprint.",
				}
			}
		case "changed":
			return nil, nil, &SshTestResponse{
				Status: "host_key_changed", Fingerprint: strp(tofu.fingerprint), Algorithm: strp(tofu.algorithm),
				ExpectedFingerprint: strp(tofu.expected), FailedStage: strp("tofu"), ErrorCode: strp("host_key_changed"),
				Message: "Host key changed! Possible MITM attack or server reinstall.",
			}
		}
		if keyErr != nil {
			return nil, nil, keyErr
		}
		es := strings.ToLower(err.Error())
		switch {
		case strings.Contains(es, "unable to authenticate"):
			if sv.AuthType == "key" {
				return nil, nil, sshErr("auth", "key_rejected", "Key rejected by server")
			}
			return nil, nil, sshErr("auth", "wrong_password", "Wrong password")
		case tofu.kind == "" && (strings.Contains(es, "version") || strings.Contains(es, "eof") || strings.Contains(es, "protocol")):
			return nil, nil, sshErr("tofu", "not_ssh", fmt.Sprintf("Not an SSH server on %s", addr))
		case strings.Contains(es, "timeout") || strings.Contains(es, "deadline"):
			return nil, nil, sshErr("reach", "host_timeout", fmt.Sprintf("Host not reachable (timeout) at %s", addr))
		}
		return nil, nil, sshErr("tofu", "ssh_handshake_failed", "SSH handshake failed: "+err.Error())
	}
	_ = conn.SetDeadline(time.Time{})
	client := ssh.NewClient(c, chans, reqs)
	go keepAlive(client)
	if tofu.kind != "new" {
		tofu = nil
	}
	return client, tofu, nil
}

func keepAlive(c *ssh.Client) {
	t := time.NewTicker(15 * time.Second)
	defer t.Stop()
	for range t.C {
		if _, _, err := c.SendRequest("keepalive@openssh.com", true, nil); err != nil {
			return
		}
	}
}

func execCapture(c *ssh.Client, cmd string) (string, error) {
	sess, err := c.NewSession()
	if err != nil {
		return "", fmt.Errorf("Failed to open SSH channel: %w", err)
	}
	defer sess.Close()
	out, err := sess.Output(cmd)
	if err != nil {
		var exitErr *ssh.ExitError
		if !errors.As(err, &exitErr) {
			return "", fmt.Errorf("SSH exec failed: %w", err)
		}
	}
	return strings.TrimSpace(string(out)), nil
}

func probeFileForArch(arch string) (string, error) {
	switch strings.TrimSpace(arch) {
	case "x86_64", "amd64":
		return "sni-probe-linux-amd64", nil
	case "aarch64", "arm64":
		return "sni-probe-linux-arm64", nil
	}
	return "", fmt.Errorf("Unsupported remote Linux architecture '%s' (supported: x86_64, aarch64)", arch)
}

func fileSHA256(path string) (string, []byte, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", nil, fmt.Errorf("Failed to read probe binary %s: %w", path, err)
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:]), b, nil
}

func shellQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

// ensureRemoteProbe uploads the probe for the remote arch unless the
// remote copy already has the same SHA-256 (ensure_remote_probe).
func ensureRemoteProbe(c *ssh.Client, probesDir string) (string, error) {
	arch, err := execCapture(c, "uname -m")
	if err != nil {
		return "", err
	}
	name, err := probeFileForArch(arch)
	if err != nil {
		return "", err
	}
	local := filepath.Join(probesDir, name)
	want, data, err := fileSHA256(local)
	if err != nil {
		return "", fmt.Errorf("Bundled probe binary not found at %s", local)
	}
	dir, err := execCapture(c, "mkdir -p "+remoteProbeDir+" && cd "+remoteProbeDir+" && pwd")
	if err != nil {
		return "", err
	}
	bin := strings.TrimSpace(dir) + "/sni-probe"
	have, _ := execCapture(c, fmt.Sprintf("sha256sum %s 2>/dev/null | awk '{print $1}'", shellQuote(bin)))
	if strings.TrimSpace(have) == want {
		return bin, nil
	}
	sess, err := c.NewSession()
	if err != nil {
		return "", fmt.Errorf("Failed to open upload channel: %w", err)
	}
	tmp := bin + ".tmp"
	sess.Stdin = bytes.NewReader(data)
	var stderr bytes.Buffer
	sess.Stderr = &stderr
	err = sess.Run(fmt.Sprintf("cat > %s && mv %s %s && chmod +x %s", shellQuote(tmp), shellQuote(tmp), shellQuote(bin), shellQuote(bin)))
	sess.Close()
	if err != nil {
		return "", fmt.Errorf("Probe upload failed: %v %s", err, strings.TrimSpace(stderr.String()))
	}
	got, err := execCapture(c, fmt.Sprintf("sha256sum %s | awk '{print $1}'", shellQuote(bin)))
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(got) != want {
		return "", fmt.Errorf("Uploaded probe SHA-256 mismatch (expected %s, got %s)", want, got)
	}
	return bin, nil
}

func cleanupRemoteProbe(c *ssh.Client, bin string) {
	_, _ = execCapture(c, "rm -f "+shellQuote(bin))
}

// runRemoteProbeStream runs `<bin> <sub>` with the job JSON on stdin and
// calls onLine for every stdout line; stderr lines become error events.
func runRemoteProbeStream(ctx context.Context, c *ssh.Client, bin, sub, job string, onLine func(string)) error {
	sess, err := c.NewSession()
	if err != nil {
		return fmt.Errorf("Failed to open SSH exec channel: %w", err)
	}
	defer sess.Close()
	sess.Stdin = strings.NewReader(job)
	stdout, err := sess.StdoutPipe()
	if err != nil {
		return err
	}
	stderr, err := sess.StderrPipe()
	if err != nil {
		return err
	}
	if err := sess.Start(shellQuote(bin) + " " + sub); err != nil {
		return fmt.Errorf("Failed to launch remote probe: %w", err)
	}
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		select {
		case <-ctx.Done():
			_ = sess.Signal(ssh.SIGTERM)
			_ = sess.Close()
		case <-stop:
		}
	}()
	errLines := make(chan string, 16)
	go func() {
		defer close(errLines)
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			if t := strings.TrimSpace(sc.Text()); t != "" {
				errLines <- t
			}
		}
	}()
	readLines(stdout, onLine)
	for t := range errLines {
		b, _ := json.Marshal(map[string]string{"type": "error", "message": t})
		onLine(string(b))
	}
	if err := sess.Wait(); err != nil && ctx.Err() == nil {
		var exitErr *ssh.ExitError
		if errors.As(err, &exitErr) {
			return fmt.Errorf("The probe on the server stopped with code %d", exitErr.ExitStatus())
		}
		return fmt.Errorf("The connection to the server was lost during the scan: %w", err)
	}
	return nil
}

func readLines(r io.Reader, onLine func(string)) {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64<<10), 4<<20)
	for sc.Scan() {
		if t := strings.TrimSpace(sc.Text()); t != "" {
			onLine(t)
		}
	}
}

// foreignResponder is a temporary TLS 1.3 responder on the foreign server.
type foreignResponder struct {
	Port int
	stop func()
}

func (r *foreignResponder) Stop() {
	if r != nil && r.stop != nil {
		r.stop()
	}
}

func startForeignResponder(ctx context.Context, sv Server, creds sshCreds, probesDir string, keepAgent bool) (*foreignResponder, error) {
	c, _, e := dialSSH(ctx, sv, false, creds)
	if e != nil {
		return nil, errors.New(e.Message)
	}
	bin, err := ensureRemoteProbe(c, probesDir)
	if err != nil {
		c.Close()
		return nil, err
	}
	sess, err := c.NewSession()
	if err != nil {
		c.Close()
		return nil, fmt.Errorf("Failed to open foreign responder channel: %w", err)
	}
	// The responder exits when its stdin closes (that is how it notices a lost
	// SSH session), and without a pipe the ssh package closes it at once.
	stdin, err := sess.StdinPipe()
	if err != nil {
		sess.Close()
		c.Close()
		return nil, fmt.Errorf("Failed to open foreign responder channel: %w", err)
	}
	stdout, _ := sess.StdoutPipe()
	cmd := fmt.Sprintf("%s responder --port %d", shellQuote(bin), sv.RealityPort)
	if err := sess.Start(cmd); err != nil {
		sess.Close()
		c.Close()
		return nil, fmt.Errorf("Failed to start foreign responder: %w", err)
	}
	ready := make(chan error, 1)
	port := sv.RealityPort
	go func() {
		sent := false
		readLines(stdout, func(line string) {
			var ev probeEvent
			if json.Unmarshal([]byte(line), &ev) != nil || sent {
				return
			}
			switch ev.Type {
			case "responder_ready":
				if ev.Port != nil {
					port = *ev.Port
				}
				sent = true
				ready <- nil
			case "error":
				sent = true
				ready <- errors.New(firstNonEmpty(ev.Message, "Responder failed"))
			}
		})
		if !sent {
			ready <- errors.New("Foreign responder exited unexpectedly (is port already in use?)")
		}
	}()
	stopFn := func() {
		_ = stdin.Close()
		_ = sess.Signal(ssh.SIGTERM)
		_ = sess.Close()
		// Without a pty the remote process can outlive the channel; end it explicitly.
		_, _ = execCapture(c, fmt.Sprintf("pkill -f %s 2>/dev/null; true", shellQuote(bin+" responder --port "+strconv.Itoa(sv.RealityPort))))
		if !keepAgent {
			cleanupRemoteProbe(c, bin)
		}
		c.Close()
	}
	select {
	case err := <-ready:
		if err != nil {
			stopFn()
			return nil, err
		}
	case <-time.After(12 * time.Second):
		stopFn()
		return nil, errors.New("Timed out waiting for foreign responder to bind")
	}
	return &foreignResponder{Port: port, stop: stopFn}, nil
}

func firstNonEmpty(v ...string) string {
	for _, s := range v {
		if s != "" {
			return s
		}
	}
	return ""
}
