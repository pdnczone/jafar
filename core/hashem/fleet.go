package hashem

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// FleetServer mirrors one server from Hashem's GET /api/jafar/fleet API.
type FleetServer struct {
	ID            int    `json:"id"`
	Name          string `json:"name"`
	Side          string `json:"side"` // "iran" | "foreign" | ""
	IPv4          string `json:"ipv4,omitempty"`
	IPv6          string `json:"ipv6,omitempty"`
	Kind          string `json:"kind"` // "panel" | "core" | "peer"
	Online        bool   `json:"online"`
	LastSeen      int64  `json:"last_seen"`
	HashemVersion string `json:"hashem_version,omitempty"`
	NeedsUpdate   bool   `json:"needs_update,omitempty"`
	UpdateReason  string `json:"update_reason,omitempty"`
	IsNew         bool   `json:"is_new,omitempty"` // local UI badge for newly arrived nodes
}

type FleetXray struct {
	LinkID   int    `json:"link_id"`
	Mode     string `json:"mode"` // "direct" | "reverse"
	Security string `json:"security"`
	SNI      string `json:"sni"`
	Target   string `json:"target,omitempty"`
	Up       bool   `json:"up"`
}

type FleetTunnel struct {
	ID              string     `json:"id"`
	Name            string     `json:"name"`
	IranServerID    int        `json:"iran_server_id"`
	ForeignServerID int        `json:"foreign_server_id"`
	Engine          string     `json:"engine"`
	Carrier         string     `json:"carrier,omitempty"`
	Ports           []int      `json:"ports,omitempty"`
	Xray            *FleetXray `json:"xray,omitempty"`
}

type FleetSnapshot struct {
	Schema            int           `json:"schema"`
	Mode              string        `json:"mode"` // "central" | "standalone"
	PanelID           string        `json:"panel_id"`
	PanelURL          string        `json:"panel_url,omitempty"`
	MinHashemVersion  string        `json:"min_hashem_version"`
	SentinelInstalled bool          `json:"sentinel_installed"`
	Servers           []FleetServer `json:"servers"`
	Tunnels           []FleetTunnel `json:"tunnels"`
}

// TestPair is a scan pair derived automatically from Hashem tunnels (or all Iran x Abroad).
type TestPair struct {
	TunnelID        string `json:"tunnel_id,omitempty"`
	TunnelName      string `json:"tunnel_name,omitempty"`
	IranServerID    int    `json:"iran_server_id"`
	ForeignServerID int    `json:"foreign_server_id"`
	Direction       string `json:"direction"` // "iran_to_abroad" | "abroad_to_iran"
	NeedsUpdate     bool   `json:"needs_update,omitempty"`
	UpdateReason    string `json:"update_reason,omitempty"`
}

// FleetMirror keeps Jafar's in-memory view synchronized with Hashem's Fleet SSE stream.
type FleetMirror struct {
	mu      sync.RWMutex
	mode    string
	lastID  uint64
	servers map[int]FleetServer
	tunnels map[string]FleetTunnel
	// History of removed server IDs is preserved outside this active map.
	removedHistory map[int]FleetServer
}

func NewFleetMirror() *FleetMirror {
	return &FleetMirror{
		servers:        map[int]FleetServer{},
		tunnels:        map[string]FleetTunnel{},
		removedHistory: map[int]FleetServer{},
	}
}

// ApplySnapshot replaces the active inventory atomically (used on initial connect and SSE gap resync).
func (m *FleetMirror) ApplySnapshot(eventID uint64, snap FleetSnapshot) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.mode = snap.Mode
	m.lastID = eventID
	nextServers := make(map[int]FleetServer, len(snap.Servers))
	for _, s := range snap.Servers {
		nextServers[s.ID] = s
	}
	for id, prev := range m.servers {
		if _, still := nextServers[id]; !still {
			m.removedHistory[id] = prev
		}
	}
	m.servers = nextServers
	nextTunnels := make(map[string]FleetTunnel, len(snap.Tunnels))
	for _, t := range snap.Tunnels {
		nextTunnels[t.ID] = t
	}
	m.tunnels = nextTunnels
}

// ApplyEvent applies one incremental SSE event (node.added/removed/updated/status,
// tunnel.created/updated/deleted). Returns needResync=true if an event ID gap is detected.
func (m *FleetMirror) ApplyEvent(eventID uint64, event string, payload json.RawMessage) (needResync bool, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if event == "snapshot" {
		var snap FleetSnapshot
		if err := json.Unmarshal(payload, &snap); err != nil {
			return false, err
		}
		m.mu.Unlock()
		m.ApplySnapshot(eventID, snap)
		m.mu.Lock()
		return false, nil
	}
	if m.lastID > 0 && eventID > m.lastID+1 {
		return true, nil
	}
	m.lastID = eventID

	switch event {
	case "node.added":
		var srv FleetServer
		if err := json.Unmarshal(payload, &srv); err != nil {
			return false, err
		}
		srv.IsNew = true
		m.servers[srv.ID] = srv
	case "node.updated", "node.status":
		var srv FleetServer
		if err := json.Unmarshal(payload, &srv); err != nil {
			return false, err
		}
		if cur, ok := m.servers[srv.ID]; ok {
			if srv.Name == "" {
				srv.Name = cur.Name
			}
			if srv.Side == "" {
				srv.Side = cur.Side
			}
			if srv.IPv4 == "" {
				srv.IPv4 = cur.IPv4
			}
			srv.IsNew = cur.IsNew
		}
		m.servers[srv.ID] = srv
	case "node.removed":
		var p struct {
			ID int `json:"id"`
		}
		if err := json.Unmarshal(payload, &p); err != nil {
			return false, err
		}
		if cur, ok := m.servers[p.ID]; ok {
			m.removedHistory[p.ID] = cur
			delete(m.servers, p.ID)
		}
	case "tunnel.created", "tunnel.updated":
		var tun FleetTunnel
		if err := json.Unmarshal(payload, &tun); err != nil {
			return false, err
		}
		m.tunnels[tun.ID] = tun
	case "tunnel.deleted":
		var p struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(payload, &p); err != nil {
			return false, err
		}
		delete(m.tunnels, p.ID)
	}
	return false, nil
}

func (m *FleetMirror) Servers() []FleetServer {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]FleetServer, 0, len(m.servers))
	for _, s := range m.servers {
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func (m *FleetMirror) RemovedHistoryCount() int {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return len(m.removedHistory)
}

// PairsFromTunnels derives default test pairs from Hashem's real tunnels,
// honoring reverse vs direct test direction and propagating NeedsUpdate flags.
func (m *FleetMirror) PairsFromTunnels() []TestPair {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]TestPair, 0, len(m.tunnels))
	for _, tun := range m.tunnels {
		dir := "iran_to_abroad"
		if tun.Xray != nil && strings.EqualFold(tun.Xray.Mode, "reverse") {
			dir = "abroad_to_iran"
		}
		fr := m.servers[tun.ForeignServerID]
		out = append(out, TestPair{
			TunnelID:        tun.ID,
			TunnelName:      tun.Name,
			IranServerID:    tun.IranServerID,
			ForeignServerID: tun.ForeignServerID,
			Direction:       dir,
			NeedsUpdate:     fr.NeedsUpdate,
			UpdateReason:    fr.UpdateReason,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TunnelID < out[j].TunnelID })
	return out
}

// ---- Dedicated Ed25519 SSO Verifier (single-use jti replay cache) ----

type SSOPayload struct {
	Iss       string `json:"iss"`
	Sub       string `json:"sub"`
	Role      string `json:"role"` // "admin" | "viewer"
	JTI       string `json:"jti"`
	Iat       int64  `json:"iat"`
	Exp       int64  `json:"exp"`
	Theme     string `json:"theme,omitempty"`
	Lang      string `json:"lang,omitempty"`
	ReturnURL string `json:"return_url,omitempty"`
}

type SSOVerifier struct {
	pub  ed25519.PublicKey
	mu   sync.Mutex
	seen map[string]int64
}

func NewSSOVerifier(pub ed25519.PublicKey) *SSOVerifier {
	return &SSOVerifier{pub: pub, seen: map[string]int64{}}
}

func (v *SSOVerifier) Verify(tok string, now time.Time) (SSOPayload, error) {
	parts := strings.Split(tok, ".")
	if len(parts) != 3 || parts[0] != "jfsso1" {
		return SSOPayload{}, errors.New("invalid sso token format")
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !ed25519.Verify(v.pub, []byte("jfsso1."+parts[1]), sig) {
		return SSOPayload{}, errors.New("invalid sso token signature")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return SSOPayload{}, errors.New("invalid sso payload encoding")
	}
	var p SSOPayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return SSOPayload{}, errors.New("invalid sso payload json")
	}
	if p.JTI == "" || now.Unix() > p.Exp {
		return SSOPayload{}, errors.New("sso token expired")
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	for k, exp := range v.seen {
		if exp < now.Unix() {
			delete(v.seen, k)
		}
	}
	if _, used := v.seen[p.JTI]; used {
		return SSOPayload{}, errors.New("sso token already used (replay)")
	}
	v.seen[p.JTI] = p.Exp
	return p, nil
}

// WriteStatusAtomic writes /opt/jafar/status.json (schema 1) atomically without secrets or IPs.
func WriteStatusAtomic(path string, status any) error {
	data, err := json.MarshalIndent(status, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), "status.*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Chmod(tmpPath, 0644); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("atomic rename status.json: %w", err)
	}
	return nil
}
