package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/jafar-project/jafar/core/nxclassify"
	"github.com/nx-panel/addon-kit/panel"
)

const (
	syncEvery = 5 * time.Minute
	pinsFile  = "nx-zones.json"
)

var errNotRegistered = errors.New("the addon is not registered with an NX panel yet")

// row is one object of the NX API. Numbers stay json.Number, so a row that
// is sent back keeps them as they came.
type row = map[string]any

func rowID(r row) string { return fmt.Sprint(r["id"]) }

func str(r row, key string) string {
	s, _ := r[key].(string)
	return s
}

// listRows reads every page of an NX list route.
func listRows(ctx context.Context, c *panel.Client, path string) ([]row, error) {
	if c == nil {
		return nil, errNotRegistered
	}
	var out []row
	for {
		var raw json.RawMessage
		if err := c.Get(ctx, fmt.Sprintf("%s?limit=1000&offset=%d", path, len(out)), &raw); err != nil {
			return nil, err
		}
		var page struct {
			Items []row `json:"items"`
			Total int   `json:"total"`
		}
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		if err := dec.Decode(&page); err != nil {
			return nil, fmt.Errorf("read %s: %w", path, err)
		}
		out = append(out, page.Items...)
		if len(page.Items) == 0 || len(out) >= page.Total {
			return out, nil
		}
	}
}

type fleetNode struct {
	ID                string          `json:"id"`
	Name              string          `json:"name"`
	Address           string          `json:"address"`
	Status            string          `json:"status"`
	Country           string          `json:"country"`
	Side              nxclassify.Side `json:"side"`
	Pinned            bool            `json:"pinned"`
	NeedsConfirmation bool            `json:"needs_confirmation"`
	Reason            string          `json:"reason"`

	ip string
}

// fleetTarget is a REALITY listener whose SNI can be changed: an inbound,
// or one profile of a tunnel.
type fleetTarget struct {
	Kind    string   `json:"kind"` // "inbound" | "tunnel"
	ID      string   `json:"id"`
	Profile int      `json:"profile"`
	Name    string   `json:"name"`
	Detail  string   `json:"detail"` // the inbound's type or the tunnel's mode
	Port    string   `json:"port"`
	SNI     string   `json:"sni"`
	Nodes   []string `json:"nodes"` // a tunnel's nodes, relay first
}

// nxFleet is the addon's copy of the panel's nodes, tunnels and inbounds.
type nxFleet struct {
	panel    func() *panel.Client
	pinsPath string
	kick     chan struct{}
	syncMu   sync.Mutex // one sync at a time

	mu       sync.Mutex
	country  func(ip string) string
	pins     map[string]nxclassify.Side
	nodes    []fleetNode
	tunnels  []nxclassify.Tunnel
	targets  []fleetTarget
	syncedAt time.Time
	err      string
}

func newNXFleet(dataDir string, client func() *panel.Client) (*nxFleet, error) {
	f := &nxFleet{
		panel:    client,
		pinsPath: filepath.Join(dataDir, pinsFile),
		kick:     make(chan struct{}, 1),
		country:  func(string) string { return "" },
		pins:     map[string]nxclassify.Side{},
	}
	return f, readJSONFile(f.pinsPath, &f.pins)
}

func (f *nxFleet) setCountry(fn func(ip string) string) {
	f.mu.Lock()
	f.country = fn
	f.mu.Unlock()
}

// wake asks for a sync soon; run does it.
func (f *nxFleet) wake() {
	select {
	case f.kick <- struct{}{}:
	default:
	}
}

func (f *nxFleet) run(ctx context.Context) {
	for {
		if err := f.sync(ctx); err != nil && !errors.Is(err, errNotRegistered) {
			log.Printf("jafar-addon: reading the NX panel failed: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-f.kick:
		case <-time.After(syncEvery):
		}
	}
}

func (f *nxFleet) sync(ctx context.Context) error {
	f.syncMu.Lock()
	defer f.syncMu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	c := f.panel()
	nodes, err := listRows(ctx, c, "/nodes")
	var tunnels, inbounds []row
	if err == nil {
		tunnels, err = listRows(ctx, c, "/tunnels")
	}
	if err == nil {
		inbounds, err = listRows(ctx, c, "/inbounds")
	}
	if err != nil {
		f.mu.Lock()
		f.err = err.Error()
		f.mu.Unlock()
		return err
	}

	fn := make([]fleetNode, 0, len(nodes))
	names := map[string]string{}
	for _, n := range nodes {
		node := fleetNode{ID: rowID(n), Name: str(n, "name"), Address: str(n, "address"), Status: str(n, "status")}
		node.ip = hostIP(node.Address)
		names[node.ID] = node.Name
		fn = append(fn, node)
	}
	var ft []nxclassify.Tunnel
	targets := []fleetTarget{}
	for _, t := range tunnels {
		tun := nxclassify.Tunnel{RelayNodeID: fmt.Sprint(t["relayNodeId"])}
		on := []string{names[tun.RelayNodeID]}
		origins, _ := t["originIds"].([]any)
		for _, o := range origins {
			id := fmt.Sprint(o)
			tun.OriginNodeIDs = append(tun.OriginNodeIDs, id)
			on = append(on, names[id])
		}
		ft = append(ft, tun)
		profiles, _ := t["profiles"].([]any)
		for i := range profiles {
			p, _ := profiles[i].(row)
			if r, err := findReality(p["tls"]); err == nil {
				targets = append(targets, fleetTarget{Kind: "tunnel", ID: rowID(t), Profile: i, Name: str(t, "name"),
					Detail: str(t, "mode"), Port: portOf(p["listenPort"]), SNI: r.sni(), Nodes: on})
			}
		}
	}
	for _, in := range inbounds {
		cfg, _ := in["config"].(row)
		if r, err := findReality(cfg["tls"]); err == nil {
			targets = append(targets, fleetTarget{Kind: "inbound", ID: rowID(in), Name: str(in, "tag"),
				Detail: str(in, "type"), Port: portOf(cfg["listen_port"]), SNI: r.sni(), Nodes: []string{}})
		}
	}

	f.mu.Lock()
	defer f.mu.Unlock()
	f.nodes, f.tunnels, f.targets = fn, ft, targets
	f.syncedAt, f.err = time.Now(), ""
	return nil
}

func portOf(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}

// hostIP is the address itself, or what its name resolves to.
func hostIP(host string) string {
	if net.ParseIP(host) != nil {
		return host
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip4", host)
	if err != nil || len(ips) == 0 {
		return ""
	}
	return ips[0].String()
}

func (f *nxFleet) view() map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	nodes := make([]fleetNode, len(f.nodes))
	in := make([]nxclassify.Node, len(f.nodes))
	for i := range f.nodes {
		n := &f.nodes[i]
		n.Country = f.country(n.ip) // here, not in sync: the table loads after the start
		in[i] = nxclassify.Node{ID: n.ID, Name: n.Name, Country: n.Country}
	}
	sides := nxclassify.ClassifyNodes(in, f.tunnels, f.pins)
	for i, n := range f.nodes {
		c := sides[n.ID]
		n.Side, n.Pinned, n.NeedsConfirmation, n.Reason = c.Side, c.Pinned, c.NeedsConfirmation, c.Reason
		nodes[i] = n
	}
	out := map[string]any{"nodes": nodes, "targets": append([]fleetTarget{}, f.targets...), "error": f.err, "synced_at": ""}
	if !f.syncedAt.IsZero() {
		out["synced_at"] = f.syncedAt.UTC().Format(time.RFC3339)
	}
	return out
}

func (f *nxFleet) pin(nodeID string, side nxclassify.Side) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if side == "" {
		delete(f.pins, nodeID)
	} else {
		f.pins[nodeID] = side
	}
	return writeJSONFile(f.pinsPath, f.pins)
}

func readJSONFile(path string, v any) error {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, v); err != nil {
		return fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	return nil
}

func writeJSONFile(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(path+".tmp", b, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

// reality is the part of an NX (sing-box) inbound TLS block that names the
// borrowed site.
type reality struct {
	tls       row
	handshake row
}

// findReality returns it, or a refusal when the block is not REALITY.
func findReality(tls any) (reality, error) {
	t, _ := tls.(row)
	r, _ := t["reality"].(row)
	h, _ := r["handshake"].(row)
	if on, _ := r["enabled"].(bool); !on || str(h, "server") == "" {
		return reality{}, refusal("this target is not a REALITY listener; nothing was changed")
	}
	return reality{tls: t, handshake: h}, nil
}

// sni is the name clients present: an empty server_name takes the
// handshake server's.
func (r reality) sni() string {
	if s := str(r.tls, "server_name"); s != "" {
		return s
	}
	return str(r.handshake, "server")
}

// siteNames are the values of the fields a change touches. A nil field is
// not in the row (or is an empty server_name) and is never added.
type siteNames struct {
	ServerName      *string      `json:"server_name,omitempty"`
	HandshakeServer string       `json:"handshake_server"`
	HandshakePort   *json.Number `json:"handshake_port,omitempty"`
	// ClientServerName is an inbound's clientConfig.tls.server_name: the
	// name put in users' links when it is set.
	ClientServerName *string `json:"client_server_name,omitempty"`
}

func (r reality) read(client row) siteNames {
	n := siteNames{HandshakeServer: str(r.handshake, "server")}
	if s := str(r.tls, "server_name"); s != "" {
		n.ServerName = &s
	}
	if p, ok := r.handshake["server_port"].(json.Number); ok {
		n.HandshakePort = &p
	}
	if s := str(client, "server_name"); s != "" {
		n.ClientServerName = &s
	}
	return n
}

func (r reality) write(client row, n siteNames) {
	r.handshake["server"] = n.HandshakeServer
	if n.ServerName != nil {
		r.tls["server_name"] = *n.ServerName
	}
	if n.HandshakePort != nil {
		r.handshake["server_port"] = *n.HandshakePort
	}
	if n.ClientServerName != nil {
		client["server_name"] = *n.ClientServerName
	}
}

// moved is n with every field that is there pointing at sni, port 443. A
// client name that was already different from the listener's is a refusal:
// links would keep a name the listener no longer answers to.
func (n siteNames) moved(sni string) (siteNames, error) {
	out := siteNames{HandshakeServer: sni}
	old := n.HandshakeServer
	if n.ServerName != nil {
		out.ServerName, old = &sni, *n.ServerName
	}
	if n.HandshakePort != nil {
		p := json.Number("443")
		out.HandshakePort = &p
	}
	if n.ClientServerName != nil {
		if !strings.EqualFold(*n.ClientServerName, old) {
			return out, refusal("the client settings of this inbound use another server name (" + *n.ClientServerName + "); change it in NX first")
		}
		out.ClientServerName = &sni
	}
	return out, nil
}
