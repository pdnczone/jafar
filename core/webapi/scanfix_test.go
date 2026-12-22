package webapi

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

// shellSSHServer runs every exec request in a real shell with HOME set to a
// temporary directory, like sshd does, so the deployed probe really runs.
func shellSSHServer(t *testing.T) Server {
	t.Helper()
	home := t.TempDir()
	// uname and sha256sum as on the Linux servers.
	bin := t.TempDir()
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	write("uname", "echo x86_64")
	if _, err := exec.LookPath("sha256sum"); err != nil {
		write("sha256sum", `exec shasum -a 256 "$@"`)
	}
	_, hostPriv, _ := ed25519.GenerateKey(rand.Reader)
	signer, _ := ssh.NewSignerFromKey(hostPriv)
	cfg := &ssh.ServerConfig{NoClientAuth: true}
	cfg.AddHostKey(signer)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	serve := func(nch ssh.NewChannel) {
		ch, reqs, err := nch.Accept()
		if err != nil {
			return
		}
		var cmd *exec.Cmd
		for req := range reqs {
			switch req.Type {
			case "exec":
				var p struct{ Command string }
				_ = ssh.Unmarshal(req.Payload, &p)
				cmd = exec.Command("/bin/sh", "-c", p.Command)
				cmd.Env = append(os.Environ(), "HOME="+home, "PATH="+bin+":"+os.Getenv("PATH"))
				cmd.Stdout, cmd.Stderr = ch, ch.Stderr()
				in, _ := cmd.StdinPipe()
				go func() { // forward stdin and its EOF
					buf := make([]byte, 32<<10)
					for {
						n, err := ch.Read(buf)
						if n > 0 {
							_, _ = in.Write(buf[:n])
						}
						if err != nil {
							_ = in.Close()
							return
						}
					}
				}()
				_ = req.Reply(cmd.Start() == nil, nil)
				go func(cmd *exec.Cmd) {
					_ = cmd.Wait()
					_, _ = ch.SendRequest("exit-status", false, ssh.Marshal(struct{ C uint32 }{uint32(cmd.ProcessState.ExitCode())}))
					ch.Close()
				}(cmd)
			case "signal":
				if cmd != nil && cmd.Process != nil {
					_ = cmd.Process.Kill()
				}
			default:
				_ = req.Reply(false, nil)
			}
		}
	}
	go func() {
		for {
			nc, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				_, chans, reqs, err := ssh.NewServerConn(nc, cfg)
				if err != nil {
					return
				}
				go ssh.DiscardRequests(reqs)
				for nch := range chans {
					go serve(nch)
				}
			}()
		}
	}()
	return Server{
		Host: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port, Username: "root", AuthType: "password",
		HostKeyFingerprint: strp(ssh.FingerprintSHA256(signer.PublicKey())), RealityMode: "temp_responder",
	}
}

func buildProbe(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	cmd := exec.Command("go", "build", "-o", filepath.Join(dir, "sni-probe-linux-amd64"), ".")
	cmd.Dir = repoFile(t, "probe")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build probe: %v\n%s", err, out)
	}
	return dir
}

// The responder used to exit at once (its stdin was closed), so every
// REALITY test on the Linux server was refused.
func TestForeignResponderStaysUp(t *testing.T) {
	sv := shellSSHServer(t)
	r, err := startForeignResponder(context.Background(), sv, sshCreds{}, buildProbe(t), true)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	addr := fmt.Sprintf("127.0.0.1:%d", r.Port)
	c, err := net.DialTimeout("tcp", addr, time.Second)
	if err != nil {
		t.Fatalf("responder is gone right after start: %v", err)
	}
	c.Close()
	r.Stop()
	for i := 0; i < 30; i++ {
		c, err := net.DialTimeout("tcp", addr, 200*time.Millisecond)
		if err != nil {
			return
		}
		c.Close()
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("responder still running after Stop")
}

func TestRemoteProbeFailureIsReported(t *testing.T) {
	sv := shellSSHServer(t)
	c, _, e := dialSSH(context.Background(), sv, false, sshCreds{})
	if e != nil {
		t.Fatal(e.Message)
	}
	defer c.Close()
	if err := runRemoteProbeStream(context.Background(), c, "/bin/sh", "-c 'exit 3'", "{}", func(string) {}); err == nil || !strings.Contains(err.Error(), "code 3") {
		t.Fatalf("a crashed probe must fail the scan, got %v", err)
	}
	if err := runRemoteProbeStream(context.Background(), c, "/bin/sh", "-c 'exit 0'", "{}", func(string) {}); err != nil {
		t.Fatal(err)
	}
}

// waitScan returns the final stage and all events of the running scan.
func waitScan(t *testing.T, events chan UiScanEvent) (string, []UiScanEvent) {
	t.Helper()
	var all []UiScanEvent
	deadline := time.After(20 * time.Second)
	for {
		select {
		case ev := <-events:
			all = append(all, ev)
			if ev.EventType == "done" {
				return deref(ev.Stage), all
			}
		case <-deadline:
			t.Fatal("scan timed out")
		}
	}
}

// A responder that cannot start must not make good SNIs look blocked.
func TestScanSkipsRealityPathWhenResponderFails(t *testing.T) {
	a := newTestApp(t)
	jobFile := filepath.Join(t.TempDir(), "job")
	bin := filepath.Join(t.TempDir(), "probe")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\ncat > "+jobFile+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	a.LocalBin = bin
	ln, _ := net.Listen("tcp", "127.0.0.1:0") // a port nobody listens on
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()
	if _, err := a.Store.SaveServer(ServerInput{Name: "de", Role: "foreign", Host: "127.0.0.1", Port: port, Username: "root", AuthType: "password"}); err != nil {
		t.Fatal(err)
	}
	events, unsub := a.scanEvents.subscribe()
	defer unsub()
	if _, err := a.StartScan(ScanStartInput{TargetMode: "all", IncludeLocal: true}); err != nil {
		t.Fatal(err)
	}
	stage, all := waitScan(t, events)
	if stage != "completed" {
		t.Fatalf("stage %q", stage)
	}
	told := false
	for _, ev := range all {
		told = told || ev.EventType == "error" && strings.Contains(deref(ev.Message), "REALITY path test skipped")
	}
	if !told {
		t.Fatal("the user was not told that the REALITY test was skipped")
	}
	job, _ := os.ReadFile(jobFile)
	if !strings.Contains(string(job), `"foreignHost":""`) {
		t.Fatalf("the path was still tested without a responder: %.200s", job)
	}
}

func TestSecondPassReplacesFirst(t *testing.T) {
	a := newTestApp(t)
	run, _ := a.Store.CreateScan(nil, nil, false, 2, "{}")
	zero := 0.0
	ins := func(domain, vantage string, ok bool, score float64, rate *float64, at string) {
		t.Helper()
		if err := a.Store.InsertResult(ScanResult{ID: newID(), ScanID: run.ID, Domain: domain, Vantage: vantage, Eligible: ok, Score: score, RealitySuccessRate: rate, CreatedAt: at}); err != nil {
			t.Fatal(err)
		}
	}
	ins("x.example", "iran_vps", true, 80, nil, "2026-01-01T00:00:00Z")
	ins("y.example", "iran_vps", true, 70, nil, "2026-01-01T00:00:01Z")
	ins("x.example", "local", true, 60, nil, "2026-01-01T00:00:02Z")
	ins("x.example", "iran_vps", false, 0, &zero, "2026-01-01T00:01:00Z")

	check := func(s *Store) {
		t.Helper()
		rows := s.ScanResults(run.ID)
		if len(rows) != 3 {
			t.Fatalf("want 3 rows, got %d: %+v", len(rows), rows)
		}
		for _, r := range rows {
			if r.Domain == "x.example" && r.Vantage == "iran_vps" && r.Eligible {
				t.Fatal("the failed second pass did not replace the first")
			}
		}
		if h := s.DomainHistory("x.example"); len(h) != 1 || h[0].Eligible {
			t.Fatalf("history counts one scan twice: %+v", h)
		}
		if p := s.ListScans()[0].PassedTargets; p == nil || *p != 1 {
			t.Fatalf("want 1 passed domain, got %v", p)
		}
	}
	check(a.Store)
	st2, err := OpenStore(a.Store.dir, "")
	if err != nil {
		t.Fatal(err)
	}
	check(st2)
}

// Same cases as second_pass_keeps_room_for_both_groups in src-tauri.
func TestSecondPass(t *testing.T) {
	list := []pass1{{"bad.ir", 100, false}}
	iranian := map[string]bool{"bad.ir": true}
	for i := range 70 {
		d := fmt.Sprintf("i%d.ir", i)
		iranian[d] = true
		list = append(list, pass1{fmt.Sprintf("f%d.example", i), 90 - float64(i)/10, true}, pass1{d, 40 - float64(i)/10, true})
	}
	got := secondPass(list, iranian)
	n := 0
	for _, d := range got {
		if iranian[d] {
			n++
		}
	}
	if len(got) != 100 || n != 50 || got[0] != "f0.example" || got[50] != "i0.ir" || contains(got, "bad.ir") {
		t.Fatalf("got %d domains, %d Iranian: %v", len(got), n, got)
	}
}

func TestAsnScore(t *testing.T) {
	u := func(v uint32) *uint32 { return &v }
	w := DefaultSettings().Weights
	de := &Server{ASN: u(24940), Country: strp("DE")}
	row := func(asn uint32, country string, cdn bool) ScanResult {
		return ScanResult{Eligible: true, Score: 80, ASN: u(asn), Country: strp(country), IsCDN: cdn,
			RecommendationReason: strp("40ms RTT · clean TLS 1.3+h2")}
	}
	for _, c := range []struct {
		name   string
		r      ScanResult
		sv     *Server
		score  float64
		reason string
	}{
		{"same network", row(24940, "DE", false), de, 89, "40ms RTT · exact ASN match · clean TLS 1.3+h2"},
		{"same country", row(1, "DE", false), de, 85.3, "40ms RTT · direct origin · clean TLS 1.3+h2"},
		{"cdn abroad", row(13335, "US", true), de, 69.7, "40ms RTT · CDN · clean TLS 1.3+h2"},
		{"no foreign server", row(1, "DE", false), nil, 79.3, "40ms RTT · direct origin · clean TLS 1.3+h2"},
	} {
		applyAsnScore(&c.r, w, c.sv)
		if c.r.Score != c.score || deref(c.r.RecommendationReason) != c.reason {
			t.Errorf("%s: got %v %q, want %v %q", c.name, c.r.Score, deref(c.r.RecommendationReason), c.score, c.reason)
		}
	}
	bad := ScanResult{ASN: u(24940), Country: strp("DE")}
	applyAsnScore(&bad, w, de)
	if bad.Score != 0 || bad.RecommendationReason != nil {
		t.Errorf("a failed SNI must keep score 0: %+v", bad)
	}
}

func TestPickServer(t *testing.T) {
	list := []Server{{ID: "i1", Role: "iran"}, {ID: "i2", Role: "iran"}, {ID: "f1", Role: "foreign"}}
	for _, c := range []struct {
		id   *string
		want string
		bad  bool
	}{{nil, "i1", false}, {strp("i2"), "i2", false}, {strp(""), "", false}, {strp("f1"), "", true}, {strp("gone"), "", true}} {
		sv, err := pickServer(list, "iran", c.id)
		got := ""
		if sv != nil {
			got = sv.ID
		}
		if got != c.want || (err != nil) != c.bad {
			t.Errorf("%q: got %q %v", deref(c.id), got, err)
		}
	}
}

func TestLocalOnlyHistory(t *testing.T) {
	a := newTestApp(t)
	run, _ := a.Store.CreateScan(nil, nil, true, 1, "{}")
	_ = a.Store.InsertResult(ScanResult{ID: newID(), ScanID: run.ID, Domain: "x.example", Vantage: "local", Eligible: true, CreatedAt: nowRFC3339()})
	if h := a.Store.DomainHistory("x.example"); len(h) != 1 {
		t.Fatalf("a local-only panel has no history: %+v", h)
	}
	if p := a.Store.ListScans()[0].PassedTargets; p == nil || *p != 1 {
		t.Fatalf("passed = %v", p)
	}
}
