package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jafar-project/jafar/core/nxclassify"
	"github.com/nx-panel/addon-kit/panel"
)

// fakeNX serves the parts of the NX API the addon uses, in NX's shapes:
// enveloped lists, a PUT per row and no GET for a single one.
type fakeNX struct {
	*httptest.Server
	mu       sync.Mutex
	lists    map[string][]row
	keys     []string
	bodies   []row
	pageSize int
	onPut    func(w http.ResponseWriter) bool // true: it has answered
	drop     bool                             // answer OK but keep nothing
}

const nxNodes = `[
 {"id":1,"name":"tehran-1","address":"185.141.104.22","status":"connected"},
 {"id":2,"name":"hel-1","address":"65.108.0.1","status":"connected"},
 {"id":3,"name":"box","address":"192.0.2.9","status":"error"}]`

const nxTunnels = `[{"id":4,"name":"eu","mode":"reverse","relayNodeId":1,"originIds":[2],"workers":4,"profiles":[
 {"listenPort":8443,"workers":0,"tls":{"enabled":true,"server_name":"tunnel-eu.internal","certificate":["PEM"]}},
 {"listenPort":9443,"workers":2,"tls":{"enabled":true,"server_name":"www.old.com","reality":{"enabled":true,"private_key":"k1","short_id":["ab"],"handshake":{"server":"www.old.com","server_port":443}}}}]}]`

const nxInbounds = `[
 {"id":7,"tag":"vless-reality","type":"vless","remark":"r","useNodeCert":false,"certificateId":null,"createdAt":1765627200,"updatedAt":1765627201,"extra":9007199254740993,
  "config":{"type":"vless","listen_port":443,"tls":{"enabled":true,"server_name":"www.old.com","reality":{"enabled":true,"private_key":"k2","short_id":["cd"],"handshake":{"server":"www.old.com","server_port":8443}}}},
  "clientConfig":{"tls":{"server_name":"www.old.com","utls":{"fingerprint":"chrome"}}}},
 {"id":8,"tag":"no-name","type":"vless","config":{"tls":{"enabled":true,"reality":{"enabled":true,"handshake":{"server":"www.old.com"}}}},"clientConfig":null},
 {"id":9,"tag":"plain-tls","type":"trojan","config":{"tls":{"enabled":true,"server_name":"a.example.com"}}},
 {"id":10,"tag":"ss","type":"shadowsocks","config":{"listen_port":1000}},
 {"id":11,"tag":"other-client","type":"vless","config":{"tls":{"enabled":true,"server_name":"www.old.com","reality":{"enabled":true,"handshake":{"server":"www.old.com","server_port":443}}}},"clientConfig":{"tls":{"server_name":"cdn.example.com"}}}]`

func decodeRows(t *testing.T, s string) []row {
	t.Helper()
	var out []row
	dec := json.NewDecoder(strings.NewReader(s))
	dec.UseNumber()
	if err := dec.Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func newFakeNX(t *testing.T) *fakeNX {
	f := &fakeNX{pageSize: 1000, lists: map[string][]row{
		"nodes": decodeRows(t, nxNodes), "tunnels": decodeRows(t, nxTunnels), "inbounds": decodeRows(t, nxInbounds),
	}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/{list}", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		rows, ok := f.lists[r.PathValue("list")]
		if !ok || r.Header.Get("Authorization") != "Bearer tok" {
			http.NotFound(w, r)
			return
		}
		off, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		page := rows[min(off, len(rows)):min(off+f.pageSize, len(rows))]
		_ = json.NewEncoder(w).Encode(map[string]any{"items": page, "total": len(rows), "limit": f.pageSize, "offset": off})
	})
	mux.HandleFunc("PUT /api/v1/{list}/{id}", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		var body row
		dec := json.NewDecoder(r.Body)
		dec.UseNumber()
		if err := dec.Decode(&body); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		f.keys = append(f.keys, r.Header.Get("Idempotency-Key"))
		f.bodies = append(f.bodies, body)
		if f.onPut != nil && f.onPut(w) {
			return
		}
		for _, x := range f.lists[r.PathValue("list")] {
			if rowID(x) == r.PathValue("id") && !f.drop {
				for k, v := range body {
					x[k] = v
				}
			}
		}
		_, _ = w.Write([]byte(`{}`))
	})
	f.Server = httptest.NewServer(mux)
	t.Cleanup(f.Close)
	return f
}

func (f *fakeNX) client() *panel.Client { return &panel.Client{Base: f.URL, Token: "tok"} }

// snapshot is the panel's whole state as JSON.
func (f *fakeNX) snapshot(t *testing.T) string {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	b, err := json.Marshal(f.lists)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func newTestApplier(t *testing.T, dir string) *nxApplier {
	t.Helper()
	a, err := newNXApplier(dir)
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func TestApplyInboundAndUndoAfterRestart(t *testing.T) {
	nx, dir, ctx := newFakeNX(t), t.TempDir(), context.Background()
	start := nx.snapshot(t)
	a := newTestApplier(t, dir)
	req := ApplyRequest{TargetKind: "inbound", TargetID: "7", NewSNI: "WWW.New.com ", OldSNI: "www.old.com", DryRun: true}

	diff, id, err := a.Apply(ctx, nx.client(), req)
	if err != nil || id != "" || diff.OldSNI != "www.old.com" || diff.NewSNI != "www.new.com" || !diff.UsersMustRefresh || diff.Name != "vless-reality" {
		t.Fatalf("dry run: %+v %q %v", diff, id, err)
	}
	if len(nx.keys) != 0 || len(a.list()) != 0 {
		t.Fatal("a dry run changed something")
	}

	req.DryRun = false
	if _, id, err = a.Apply(ctx, nx.client(), req); err != nil || id == "" {
		t.Fatalf("apply: %q %v", id, err)
	}
	// Only the site's name and port moved: everything else is as it was.
	got := nx.lists["inbounds"][0]
	exp := decodeRows(t, strings.NewReplacer("www.old.com", "www.new.com", `"server_port":8443`, `"server_port":443`).Replace(nxInbounds))[0]
	if !reflect.DeepEqual(got, exp) {
		t.Fatalf("got  %v\nwant %v", got, exp)
	}
	for _, k := range []string{"id", "createdAt", "updatedAt"} {
		if _, ok := nx.bodies[0][k]; ok {
			t.Errorf("the PUT carries the read-only %s", k)
		}
	}

	// A restart keeps the undo.
	a = newTestApplier(t, dir)
	if l := a.list(); len(l) != 1 || l[0].ID != id {
		t.Fatalf("changes after a restart: %+v", l)
	}
	if _, err := a.Undo(ctx, nx.client(), id); err != nil {
		t.Fatal(err)
	}
	if end := nx.snapshot(t); end != start {
		t.Fatalf("undo did not restore the panel:\n%s\n%s", start, end)
	}
	if len(nx.keys) != 2 || nx.keys[0] == "" || nx.keys[1] == "" || nx.keys[0] == nx.keys[1] {
		t.Fatalf("idempotency keys: %q", nx.keys)
	}
	if len(newTestApplier(t, dir).list()) != 0 {
		t.Fatal("an undone change is still offered")
	}
}

func TestApplyTunnelProfile(t *testing.T) {
	nx, ctx := newFakeNX(t), context.Background()
	start := nx.snapshot(t)
	a := newTestApplier(t, t.TempDir())
	diff, id, err := a.Apply(ctx, nx.client(), ApplyRequest{TargetKind: "tunnel", TargetID: "4", Profile: 1, NewSNI: "www.new.com"})
	if err != nil || diff.UsersMustRefresh || diff.Name != "eu" {
		t.Fatalf("%+v %v", diff, err)
	}
	if b := nx.bodies[0]; len(b) != 1 || b["profiles"] == nil {
		t.Fatalf("a tunnel PUT must carry only profiles, got %v", b)
	}
	exp := decodeRows(t, strings.ReplaceAll(nxTunnels, "www.old.com", "www.new.com"))
	if !reflect.DeepEqual(nx.lists["tunnels"], exp) {
		t.Fatalf("got %v", nx.lists["tunnels"])
	}
	if _, err := a.Undo(ctx, nx.client(), id); err != nil || nx.snapshot(t) != start {
		t.Fatalf("undo: %v", err)
	}
}

func TestApplyNeverAddsFields(t *testing.T) {
	nx := newFakeNX(t)
	a := newTestApplier(t, t.TempDir())
	if _, _, err := a.Apply(context.Background(), nx.client(), ApplyRequest{TargetKind: "inbound", TargetID: "8", NewSNI: "www.new.com"}); err != nil {
		t.Fatal(err)
	}
	exp := decodeRows(t, strings.ReplaceAll(nxInbounds, "www.old.com", "www.new.com"))[1]
	if got := nx.lists["inbounds"][1]; !reflect.DeepEqual(got, exp) {
		t.Fatalf("got %v", got)
	}
}

func TestApplyRefusals(t *testing.T) {
	nx := newFakeNX(t)
	start := nx.snapshot(t)
	a := newTestApplier(t, t.TempDir())
	for name, req := range map[string]ApplyRequest{
		"plain TLS inbound":  {TargetKind: "inbound", TargetID: "9", NewSNI: "www.new.com"},
		"no TLS inbound":     {TargetKind: "inbound", TargetID: "10", NewSNI: "www.new.com"},
		"other client name":  {TargetKind: "inbound", TargetID: "11", NewSNI: "www.new.com"},
		"plain TLS profile":  {TargetKind: "tunnel", TargetID: "4", Profile: 0, NewSNI: "www.new.com"},
		"no such profile":    {TargetKind: "tunnel", TargetID: "4", Profile: 2, NewSNI: "www.new.com"},
		"no such row":        {TargetKind: "inbound", TargetID: "99", NewSNI: "www.new.com"},
		"unknown kind":       {TargetKind: "node", TargetID: "1", NewSNI: "www.new.com"},
		"not a domain":       {TargetKind: "inbound", TargetID: "7", NewSNI: "1.2.3.4"},
		"changed since read": {TargetKind: "inbound", TargetID: "7", NewSNI: "www.new.com", OldSNI: "www.older.com"},
	} {
		_, _, err := a.Apply(context.Background(), nx.client(), req)
		if !errors.As(err, new(refusal)) {
			t.Errorf("%s: got %v, want a refusal", name, err)
		}
	}
	if len(nx.keys) != 0 || nx.snapshot(t) != start || len(a.list()) != 0 {
		t.Fatal("a refused change wrote something")
	}
	if _, _, err := a.Apply(context.Background(), nil, ApplyRequest{TargetKind: "inbound", TargetID: "7", NewSNI: "www.new.com"}); !errors.Is(err, errNotRegistered) {
		t.Fatalf("unregistered: %v", err)
	}
}

func TestApplyFailures(t *testing.T) {
	ctx := context.Background()
	req := ApplyRequest{TargetKind: "inbound", TargetID: "7", NewSNI: "www.new.com"}

	// NX refuses: the reason is passed on and no undo is offered.
	nx, a := newFakeNX(t), newTestApplier(t, t.TempDir())
	nx.onPut = func(w http.ResponseWriter) bool {
		http.Error(w, `{"error":"missing scope pool:write"}`, http.StatusForbidden)
		return true
	}
	if _, _, err := a.Apply(ctx, nx.client(), req); err == nil || !strings.Contains(err.Error(), "pool:write") || len(a.list()) != 0 {
		t.Fatalf("refused by NX: %v, %d changes", err, len(a.list()))
	}

	// The connection dies once: the same key is sent again.
	nx, a = newFakeNX(t), newTestApplier(t, t.TempDir())
	n := 0
	nx.onPut = func(http.ResponseWriter) bool {
		if n++; n == 1 {
			panic(http.ErrAbortHandler)
		}
		return false
	}
	if _, _, err := a.Apply(ctx, nx.client(), req); err != nil || len(nx.keys) != 2 || nx.keys[0] != nx.keys[1] {
		t.Fatalf("retry: %v %q", err, nx.keys)
	}

	// NX says OK but keeps nothing: that is an error.
	nx, a = newFakeNX(t), newTestApplier(t, t.TempDir())
	nx.drop = true
	if _, _, err := a.Apply(ctx, nx.client(), req); err == nil {
		t.Fatal("an unkept change was reported as done")
	}
}

func TestUndoKeepsLaterEdits(t *testing.T) {
	nx, a, ctx := newFakeNX(t), newTestApplier(t, t.TempDir()), context.Background()
	req := ApplyRequest{TargetKind: "inbound", TargetID: "7", NewSNI: "www.new.com"}
	_, first, err := a.Apply(ctx, nx.client(), req)
	if err != nil {
		t.Fatal(err)
	}
	nx.lists["inbounds"][0]["remark"] = "edited later"
	req.NewSNI = "www.third.com"
	_, second, err := a.Apply(ctx, nx.client(), req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.Undo(ctx, nx.client(), first); !errors.As(err, new(refusal)) {
		t.Fatalf("undo over a newer change: %v", err)
	}
	for _, id := range []string{second, first} {
		if _, err := a.Undo(ctx, nx.client(), id); err != nil {
			t.Fatal(err)
		}
	}
	got := nx.lists["inbounds"][0]
	r, err := findReality(got["config"].(row)["tls"])
	if err != nil || r.sni() != "www.old.com" || got["remark"] != "edited later" {
		t.Fatalf("after both undos: %v", got)
	}
}

func TestFleetSync(t *testing.T) {
	nx, dir := newFakeNX(t), t.TempDir()
	nx.pageSize = 2 // paging
	f, err := newNXFleet(dir, nx.client)
	if err != nil {
		t.Fatal(err)
	}
	f.setCountry(func(ip string) string {
		return map[string]string{"185.141.104.22": "IR", "65.108.0.1": "FI"}[ip]
	})
	if err := f.sync(context.Background()); err != nil {
		t.Fatal(err)
	}
	v := f.view()
	nodes, targets := v["nodes"].([]fleetNode), v["targets"].([]fleetTarget)
	if len(nodes) != 3 || nodes[0].Side != nxclassify.SideIran || nodes[1].Side != nxclassify.SideAbroad || nodes[1].Country != "FI" || !nodes[2].NeedsConfirmation {
		t.Fatalf("nodes: %+v", nodes)
	}
	want := []fleetTarget{
		{Kind: "tunnel", ID: "4", Profile: 1, Name: "eu", Detail: "reverse", Port: "9443", SNI: "www.old.com", Nodes: []string{"tehran-1", "hel-1"}},
		{Kind: "inbound", ID: "7", Name: "vless-reality", Detail: "vless", Port: "443", SNI: "www.old.com", Nodes: []string{}},
		{Kind: "inbound", ID: "8", Name: "no-name", Detail: "vless", SNI: "www.old.com", Nodes: []string{}},
		{Kind: "inbound", ID: "11", Name: "other-client", Detail: "vless", SNI: "www.old.com", Nodes: []string{}},
	}
	if !reflect.DeepEqual(targets, want) {
		t.Fatalf("targets: %+v", targets)
	}

	// A pinned side survives a restart, and an empty one goes back to auto.
	if err := f.pin("3", nxclassify.SideIran); err != nil {
		t.Fatal(err)
	}
	if f, err = newNXFleet(dir, nx.client); err != nil || f.pins["3"] != nxclassify.SideIran {
		t.Fatalf("pins after a restart: %v %v", f.pins, err)
	}

	// A failed sync keeps the last list and says what went wrong.
	_ = f.sync(context.Background())
	nx.Close()
	if err := f.sync(context.Background()); err == nil {
		t.Fatal("a sync with the panel down succeeded")
	}
	if v := f.view(); len(v["nodes"].([]fleetNode)) != 3 || v["error"] == "" {
		t.Fatalf("after a failed sync: %v", v)
	}
}

func TestNXRoutes(t *testing.T) {
	srv, err := newJafarAddonServer(t.TempDir(), "")
	if err != nil {
		t.Fatal(err)
	}
	h := srv.handler()
	call := func(method, path, body string, signedIn bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, bytes.NewReader([]byte(body)))
		r.Header.Set("Content-Type", "application/json")
		if signedIn {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: srv.admin.newSession(time.Now())})
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	for _, c := range []struct {
		method, path, body string
		code               int
	}{
		{"GET", "/api/nx/topology", "", 200},
		{"POST", "/api/nx/refresh", "{}", 503},
		{"POST", "/api/nx/apply", `{"target_kind":"inbound","target_id":"7","new_sni":"www.new.com"}`, 503},
		{"POST", "/api/nx/apply", `{"target_kind":"inbound","target_id":"7","new_sni":"nope"}`, 409},
		{"POST", "/api/nx/undo", `{"undo_id":"x"}`, 409},
		{"POST", "/api/nx/override", `{"node_id":"1","zone":"mars"}`, 400},
		{"POST", "/api/nx/override", `{"node_id":"1","zone":"iran"}`, 200},
		{"GET", "/api/nx/agent-install-cmd?node_id=1", "", 404},
	} {
		if w := call(c.method, c.path, c.body, true); w.Code != c.code {
			t.Errorf("%s %s: %d %s, want %d", c.method, c.path, w.Code, w.Body, c.code)
		}
		if w := call(c.method, c.path, c.body, false); w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s without sign-in: %d", c.method, c.path, w.Code)
		}
	}
}

func TestClaimCodeFromInstall(t *testing.T) {
	t.Setenv("NX_CLAIM_CODE", "FROM-THE-PANEL")
	srv, err := newJafarAddonServer(t.TempDir(), "")
	if err != nil {
		t.Fatal(err)
	}
	if got := srv.kit.ClaimCode(); got != "FROM-THE-PANEL" {
		t.Fatalf("claim code %q, want the one of the install", got)
	}
}
