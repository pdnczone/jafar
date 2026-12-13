package hashem

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"
)

func TestFleetMirror_AddRemoveRenameSideAndPairs(t *testing.T) {
	m := NewFleetMirror()
	m.ApplySnapshot(1, FleetSnapshot{
		Schema: 1,
		Mode:   "central",
		Servers: []FleetServer{
			{ID: 0, Name: "Tehran-Shatel-01", Side: "iran", Online: true},
			{ID: 2, Name: "Hetzner-FSN1-02", Side: "foreign", Online: true},
		},
		Tunnels: []FleetTunnel{
			{
				ID: "xray:0:1", Name: "xray-eu-01",
				IranServerID: 0, ForeignServerID: 2, Engine: "xray",
				Xray: &FleetXray{LinkID: 1, Mode: "reverse", Security: "reality", SNI: "swcdn.apple.com", Up: true},
			},
		},
	})

	// 1. Add a new node -> marked IsNew=true.
	addRaw, _ := json.Marshal(FleetServer{ID: 3, Name: "Vultr-AMS-03", Side: "foreign", Online: true, NeedsUpdate: true, UpdateReason: "needs Hashem ≥ 2.18.0"})
	resync, err := m.ApplyEvent(2, "node.added", addRaw)
	if err != nil || resync {
		t.Fatalf("node.added failed: resync=%v err=%v", resync, err)
	}

	// 2. Rename & change side of node 3.
	updRaw, _ := json.Marshal(FleetServer{ID: 3, Name: "Vultr-AMS-Renamed", Side: "iran", Online: true})
	if resync, err := m.ApplyEvent(3, "node.updated", updRaw); err != nil || resync {
		t.Fatalf("node.updated failed: resync=%v err=%v", resync, err)
	}
	var found3 *FleetServer
	for _, s := range m.Servers() {
		if s.ID == 3 {
			c := s
			found3 = &c
		}
	}
	if found3 == nil || !found3.IsNew || found3.Name != "Vultr-AMS-Renamed" || found3.Side != "iran" {
		t.Fatalf("unexpected node 3 after rename/side change: %+v", found3)
	}

	// 3. Remove node 3 -> disappears from active list, preserved in history.
	if resync, err := m.ApplyEvent(4, "node.removed", json.RawMessage(`{"id":3}`)); err != nil || resync {
		t.Fatalf("node.removed failed: resync=%v err=%v", resync, err)
	}
	if len(m.Servers()) != 2 || m.RemovedHistoryCount() != 1 {
		t.Fatalf("expected 2 active servers & 1 removed history, got %d / %d", len(m.Servers()), m.RemovedHistoryCount())
	}

	// 4. Event ID gap triggers resync signal.
	if resync, err := m.ApplyEvent(10, "node.status", json.RawMessage(`{"id":2,"online":false}`)); err != nil || !resync {
		t.Fatalf("expected gap resync=true, got resync=%v err=%v", resync, err)
	}

	// 5. Pairs derived from tunnels honor reverse mode (abroad_to_iran).
	pairs := m.PairsFromTunnels()
	if len(pairs) != 1 || pairs[0].Direction != "abroad_to_iran" || pairs[0].TunnelName != "xray-eu-01" {
		t.Fatalf("unexpected tunnel pairs: %+v", pairs)
	}
}

func TestSSOVerifier_ExpiryReplayAndAtomicStatus(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	v := NewSSOVerifier(pub)
	now := time.Unix(1765612800, 0)
	p := SSOPayload{Iss: "hashem:abc", Sub: "viewer", Role: "viewer", JTI: "jti-1", Iat: now.Unix(), Exp: now.Add(60 * time.Second).Unix()}
	raw, _ := json.Marshal(p)
	enc := base64.RawURLEncoding.EncodeToString(raw)
	sig := base64.RawURLEncoding.EncodeToString(ed25519.Sign(priv, []byte("jfsso1."+enc)))
	tok := "jfsso1." + enc + "." + sig

	got, err := v.Verify(tok, now.Add(5*time.Second))
	if err != nil || got.Role != "viewer" {
		t.Fatalf("expected valid viewer token, got err=%v role=%q", err, got.Role)
	}
	if _, err := v.Verify(tok, now.Add(10*time.Second)); err == nil {
		t.Fatal("expected replay rejection")
	}
	if err := WriteStatusAtomic(filepath.Join(t.TempDir(), "status.json"), map[string]any{"schema": 1}); err != nil {
		t.Fatalf("WriteStatusAtomic failed: %v", err)
	}
}
