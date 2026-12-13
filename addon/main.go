package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jafar-project/jafar/core/nxclassify"
	"github.com/jafar-project/jafar/core/webapi"
	"github.com/nx-panel/addon-kit/addon"
	"github.com/nx-panel/addon-kit/auth"
	"github.com/nx-panel/addon-kit/web"
)

//go:embed nx-addon.json
var embeddedManifest []byte

const addonVersion = "1.1.0"

type jafarAddonServer struct {
	kit       *addon.Addon
	dataDir   string
	webDir    string
	applier   *nxApplier
	limiter   *auth.Limiter
	admin     *adminAuth
	scanner   http.Handler // the panel's /api/v1 scanner API (nil: not attached)
	mu        sync.Mutex
	overrides map[string]nxclassify.Side
	newNodes  map[string]bool
	nodes     []nxclassify.Node
	tunnels   []nxclassify.Tunnel
	tokens    map[string]string // one-time node agent pairing tokens
}

func newJafarAddonServer(dataDir, webDir string) (*jafarAddonServer, error) {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	kit, err := addon.New(addon.Config{
		Manifest: embeddedManifest,
		DataDir:  dataDir,
	})
	if err != nil {
		return nil, err
	}
	s := &jafarAddonServer{
		kit:       kit,
		dataDir:   dataDir,
		webDir:    webDir,
		applier:   newNXApplier(),
		limiter:   auth.NewLimiter(5, 15*time.Minute),
		overrides: make(map[string]nxclassify.Side),
		newNodes:  make(map[string]bool),
		tokens:    make(map[string]string),
	}
	s.admin, err = loadAdminAuth(dataDir, kit.NewInstall(), addon.Option("admin_password"), s.limiter)
	if err != nil {
		return nil, err
	}
	if err := kit.NewInstallApplied(); err != nil {
		return nil, err
	}
	kit.OnEvent(s.handleNXEvent)
	return s, nil
}

// attachScanner serves the web panel's scanner API (servers, SNIs, scans)
// from this addon, behind the admin sign-in.
func (s *jafarAddonServer) attachScanner(opts webapi.Options) error {
	app, err := webapi.New(opts)
	if err != nil {
		return err
	}
	go app.RunScheduler(context.Background())
	s.scanner = app.Handler()
	return nil
}

func (s *jafarAddonServer) handleNXEvent(ev addon.Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch ev.Event {
	case "node.connected":
		var payload struct {
			ID      string `json:"id"`
			Name    string `json:"name"`
			Address string `json:"address"`
			Country string `json:"country"`
		}
		if err := json.Unmarshal(ev.Data, &payload); err == nil && payload.ID != "" {
			s.newNodes[payload.ID] = true
			found := false
			for i := range s.nodes {
				if s.nodes[i].ID == payload.ID {
					s.nodes[i].Name = payload.Name
					s.nodes[i].Address = payload.Address
					if payload.Country != "" {
						s.nodes[i].Country = payload.Country
					}
					found = true
					break
				}
			}
			if !found {
				s.nodes = append(s.nodes, nxclassify.Node{
					ID:      payload.ID,
					Name:    payload.Name,
					Address: payload.Address,
					Country: payload.Country,
				})
			}
		}
	case "node.disconnected":
		var payload struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(ev.Data, &payload); err == nil && payload.ID != "" {
			delete(s.newNodes, payload.ID)
		}
	}
}

func (s *jafarAddonServer) handler() http.Handler {
	mux := http.NewServeMux()
	// Mount addon-kit endpoints: /.well-known/nx-addon.json, /nx/setup, /nx/events, /health
	s.kit.Mount(mux)
	s.admin.mount(mux)
	if s.scanner != nil {
		mux.Handle("/api/v1/", s.admin.requireAPI(http.StripPrefix("/api/v1", s.scanner)))
	}

	// The addon's own API: admin only.
	nx := http.NewServeMux()
	mux.Handle("/api/nx/", s.admin.requireAPI(nx))

	nx.HandleFunc("GET /api/nx/topology", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		nodes := append([]nxclassify.Node(nil), s.nodes...)
		tunnels := append([]nxclassify.Tunnel(nil), s.tunnels...)
		overrides := make(map[string]nxclassify.Side, len(s.overrides))
		for k, v := range s.overrides {
			overrides[k] = v
		}
		newFlags := make(map[string]bool, len(s.newNodes))
		for k, v := range s.newNodes {
			newFlags[k] = v
		}
		s.mu.Unlock()

		classified := nxclassify.ClassifyNodes(nodes, tunnels, overrides)
		pairs := nxclassify.BuildTestPairs(nodes, tunnels, classified)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"nodes":     classified,
			"pairs":     pairs,
			"new_nodes": newFlags,
		})
	})

	nx.HandleFunc("POST /api/nx/override", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			NodeID string          `json:"node_id"`
			Zone   nxclassify.Side `json:"zone"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.NodeID == "" {
			http.Error(w, `{"error":"node_id and zone required"}`, http.StatusBadRequest)
			return
		}
		s.mu.Lock()
		s.overrides[body.NodeID] = body.Zone
		s.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok"})
	})

	nx.HandleFunc("POST /api/nx/apply", func(w http.ResponseWriter, r *http.Request) {
		creds := s.kit.Credentials()
		if creds == nil {
			http.Error(w, `{"error":"addon not registered with NX Panel yet"}`, http.StatusServiceUnavailable)
			return
		}
		var req ApplyRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, `{"error":"invalid json"}`, http.StatusBadRequest)
			return
		}
		diff, undoID, err := s.applier.Apply(r.Context(), creds.Panel.URL, creds.Token, req)
		if err != nil {
			http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":  "ok",
			"diff":    diff,
			"undo_id": undoID,
		})
	})

	nx.HandleFunc("POST /api/nx/undo", func(w http.ResponseWriter, r *http.Request) {
		creds := s.kit.Credentials()
		if creds == nil {
			http.Error(w, `{"error":"addon not registered with NX Panel yet"}`, http.StatusServiceUnavailable)
			return
		}
		var body struct {
			UndoID string `json:"undo_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.UndoID == "" {
			http.Error(w, `{"error":"undo_id required"}`, http.StatusBadRequest)
			return
		}
		snap, err := s.applier.Undo(r.Context(), creds.Panel.URL, creds.Token, body.UndoID)
		if err != nil {
			http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "restored_sni": snap.OldSNI})
	})

	nx.HandleFunc("GET /api/nx/agent-install-cmd", func(w http.ResponseWriter, r *http.Request) {
		nodeID := strings.TrimSpace(r.URL.Query().Get("node_id"))
		if nodeID == "" {
			http.Error(w, `{"error":"node_id required"}`, http.StatusBadRequest)
			return
		}
		tok := "jagent_" + randomHex(16)
		s.mu.Lock()
		s.tokens[tok] = nodeID
		s.mu.Unlock()
		cmd := fmt.Sprintf(
			"curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh | sudo bash -s -- --agent-token %s --nice 15 --mem-cap 128M --port-range 42000-42999",
			tok,
		)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"node_id":       nodeID,
			"command":       cmd,
			"port_range":    "42000-42999",
			"firewall_note": "Allow the temporary responder port (42000-42999/tcp) in your server firewall during tests; NX Panel does not open ports automatically. Never binds nx-node port 62050 or inbound ports.",
		})
	})

	if s.webDir != "" {
		absWeb, _ := filepath.Abs(s.webDir)
		mux.Handle("/", s.admin.requirePage(http.FileServer(http.Dir(absWeb))))
	}
	return mux
}

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "--version" || os.Args[1] == "version") {
		fmt.Printf("jafar-addon v%s\n", addonVersion)
		return
	}
	port := flag.Int("port", 34822, "Listen port")
	dataDir := flag.String("data-dir", "/var/lib/jafar", "Addon data directory")
	webDir := flag.String("web-dir", "/opt/jafar/web", "Static web UI directory")
	probesDir := flag.String("probes-dir", "/opt/jafar/probes", "Directory with sni-probe-linux-{amd64,arm64}")
	sniDB := flag.String("sni-db", "/opt/jafar/sni-db.json", "Bundled SNI database")
	asnDB := flag.String("asn-db", "/opt/jafar/ip2asn-v4-u32.tsv.gz", "Offline IP-to-ASN table")
	flag.Parse()

	if p := addon.Option("port"); p != "" {
		if n, err := strconv.Atoi(p); err == nil && n > 0 {
			*port = n
		}
	}
	if d := os.Getenv("JAFAR_DATA_DIR"); d != "" {
		*dataDir = d
	}

	base, err := web.BasePath(addon.Option("path"))
	if err != nil {
		log.Fatalf("jafar-addon: path option: %v", err)
	}
	srv, err := newJafarAddonServer(*dataDir, *webDir)
	if err != nil {
		log.Fatalf("init jafar-addon: %v", err)
	}
	if err := srv.attachScanner(webapi.Options{
		DataDir:   filepath.Join(*dataDir, "app"),
		SniDBPath: *sniDB,
		AsnDBPath: *asnDB,
		ProbesDir: *probesDir,
	}); err != nil {
		log.Fatalf("init scanner: %v", err)
	}
	addr := fmt.Sprintf("0.0.0.0:%d", *port)
	log.Printf("jafar-addon v%s listening on %s (data=%s)", addonVersion, addr, *dataDir)
	// Everything lives under the install's secret path; /health also answers
	// at the root for the container health check.
	log.Fatal(http.ListenAndServe(addr, web.Mount(base, srv.handler(), "/health")))
}
