package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/jafar-project/jafar/core/nxclassify"
	"github.com/jafar-project/jafar/core/webapi"
	"github.com/nx-panel/addon-kit/addon"
	"github.com/nx-panel/addon-kit/auth"
	"github.com/nx-panel/addon-kit/panel"
	"github.com/nx-panel/addon-kit/web"
)

//go:embed nx-addon.json
var embeddedManifest []byte

const addonVersion = "1.2.0"

type jafarAddonServer struct {
	kit     *addon.Addon
	dataDir string
	webDir  string
	applier *nxApplier
	fleet   *nxFleet
	limiter *auth.Limiter
	admin   *adminAuth
	scanner http.Handler // the panel's /api/v1 scanner API (nil: not attached)
}

func newJafarAddonServer(dataDir, webDir string) (*jafarAddonServer, error) {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	kit, err := addon.New(addon.Config{
		Manifest: embeddedManifest,
		DataDir:  dataDir,
	}.FromEnv()) // the claim code the panel installed this with
	if err != nil {
		return nil, err
	}
	s := &jafarAddonServer{
		kit:     kit,
		dataDir: dataDir,
		webDir:  webDir,
		limiter: auth.NewLimiter(5, 15*time.Minute),
	}
	if s.applier, err = newNXApplier(dataDir); err != nil {
		return nil, err
	}
	if s.fleet, err = newNXFleet(dataDir, s.panel); err != nil {
		return nil, err
	}
	s.admin, err = loadAdminAuth(dataDir, kit.NewInstall(), addon.Option("admin_password"), s.limiter)
	if err != nil {
		return nil, err
	}
	if err := kit.NewInstallApplied(); err != nil {
		return nil, err
	}
	kit.OnSetup(func(addon.Credentials) { s.fleet.wake() })
	kit.OnEvent(func(ev addon.Event) {
		if ev.Event == "node.connected" || ev.Event == "node.disconnected" {
			s.fleet.wake()
		}
	})
	return s, nil
}

// panel is a client for the NX panel this addon is registered with, or nil.
func (s *jafarAddonServer) panel() *panel.Client {
	c := s.kit.Credentials()
	if c == nil {
		return nil
	}
	return &panel.Client{Base: c.Panel.URL, Token: c.Token}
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
	s.fleet.setCountry(func(ip string) string {
		if info := app.ASN.Lookup(ip); info != nil {
			return info.Country
		}
		return ""
	})
	return nil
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
		writeJSONResp(w, s.topology())
	})

	nx.HandleFunc("POST /api/nx/refresh", func(w http.ResponseWriter, r *http.Request) {
		if err := s.fleet.sync(r.Context()); err != nil {
			nxError(w, err)
			return
		}
		writeJSONResp(w, s.topology())
	})

	// An empty zone goes back to the automatic one.
	nx.HandleFunc("POST /api/nx/override", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			NodeID string          `json:"node_id"`
			Zone   nxclassify.Side `json:"zone"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.NodeID == "" ||
			(body.Zone != "" && body.Zone != nxclassify.SideIran && body.Zone != nxclassify.SideAbroad) {
			jsonError(w, http.StatusBadRequest, "node_id and zone (iran, abroad or empty) required")
			return
		}
		if err := s.fleet.pin(body.NodeID, body.Zone); err != nil {
			jsonError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSONResp(w, s.topology())
	})

	nx.HandleFunc("POST /api/nx/apply", func(w http.ResponseWriter, r *http.Request) {
		var req ApplyRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			jsonError(w, http.StatusBadRequest, "invalid json")
			return
		}
		diff, undoID, err := s.applier.Apply(r.Context(), s.panel(), req)
		if err != nil {
			nxError(w, err)
			return
		}
		if !req.DryRun {
			s.fleet.wake()
		}
		writeJSONResp(w, map[string]any{"diff": diff, "undo_id": undoID})
	})

	nx.HandleFunc("POST /api/nx/undo", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			UndoID string `json:"undo_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.UndoID == "" {
			jsonError(w, http.StatusBadRequest, "undo_id required")
			return
		}
		snap, err := s.applier.Undo(r.Context(), s.panel(), body.UndoID)
		if err != nil {
			nxError(w, err)
			return
		}
		s.fleet.wake()
		writeJSONResp(w, map[string]any{"restored_sni": snap.OldSNI})
	})

	if s.webDir != "" {
		absWeb, _ := filepath.Abs(s.webDir)
		mux.Handle("/", s.admin.requirePage(http.FileServer(http.Dir(absWeb))))
	}
	return mux
}

// topology is what the NX page shows.
func (s *jafarAddonServer) topology() map[string]any {
	out := s.fleet.view()
	out["registered"] = s.kit.Credentials() != nil
	out["changes"] = s.applier.list()
	return out
}

// nxError answers with what went wrong between the addon and NX.
func nxError(w http.ResponseWriter, err error) {
	code := http.StatusBadGateway
	switch {
	case errors.Is(err, errNotRegistered):
		code = http.StatusServiceUnavailable
	case errors.As(err, new(refusal)):
		code = http.StatusConflict
	}
	jsonError(w, code, err.Error())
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
	go srv.fleet.run(context.Background())
	addr := fmt.Sprintf("0.0.0.0:%d", *port)
	log.Printf("jafar-addon v%s listening on %s (data=%s)", addonVersion, addr, *dataDir)
	// Everything lives under the install's secret path; /health also answers
	// at the root for the container health check.
	log.Fatal(http.ListenAndServe(addr, web.Mount(base, srv.handler(), "/health")))
}
