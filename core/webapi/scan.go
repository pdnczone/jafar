package webapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

// App holds the server-side state shared by the HTTP handlers.
type App struct {
	Store     *Store
	ASN       *AsnDB
	ProbesDir string // sni-probe-linux-{amd64,arm64}
	LocalBin  string // probe run on this server ("local" vantage)
	SniDBURLs []SniDBSource
	hashem    *hashemLink // nil unless Options.HashemLink

	scanEvents     *hub[UiScanEvent]
	discoverEvents *hub[UiDiscoverEvent]

	mu         sync.Mutex
	scanCancel context.CancelFunc
	discoverOn bool
}

type Options struct {
	DataDir   string
	SniDBPath string
	AsnDBPath string
	ProbesDir string
	LocalBin  string
	// HashemLink serves /hashem: the NX addon has a panel of its own.
	HashemLink bool
}

func New(opts Options) (*App, error) {
	st, err := OpenStore(opts.DataDir, opts.SniDBPath)
	if err != nil {
		return nil, err
	}
	a := &App{
		Store: st, ASN: &AsnDB{}, ProbesDir: opts.ProbesDir, LocalBin: opts.LocalBin,
		SniDBURLs:      defaultSniDBSources,
		scanEvents:     newHub[UiScanEvent](),
		discoverEvents: newHub[UiDiscoverEvent](),
	}
	if a.LocalBin == "" && a.ProbesDir != "" {
		if name, err := probeFileForArch(runtime.GOARCH); err == nil {
			a.LocalBin = filepath.Join(a.ProbesDir, name)
		}
	}
	if opts.HashemLink {
		a.hashem = openHashemLink(opts.DataDir)
	}
	if opts.AsnDBPath != "" {
		go func() {
			if db, err := LoadAsnDB(opts.AsnDBPath); err == nil {
				a.ASN.mu.Lock()
				a.ASN.ranges = db.ranges
				a.ASN.mu.Unlock()
			}
		}()
	}
	return a, nil
}

func (a *App) creds(id string) sshCreds {
	sec, key := a.Store.ServerSecrets(id)
	return sshCreds{Secret: sec, InlineKey: key}
}

func (a *App) emitScan(ev UiScanEvent) { a.scanEvents.publish(ev) }

func (a *App) scanEvent(scanID, typ, vantage string) UiScanEvent {
	ev := UiScanEvent{ScanID: scanID, EventType: typ}
	if vantage != "" {
		ev.Vantage = strp(vantage)
	}
	return ev
}

func (a *App) processProbeResult(scanID string, p *probeResult, sniMap map[string]string, w ScoringWeights, foreign *Server) ScanResult {
	r := ScanResult{
		ID: newID(), ScanID: scanID, Domain: p.Domain, Vantage: firstNonEmpty(p.Vantage, "iran_vps"),
		Eligible: p.Eligible, DisqualifyReason: optStr(p.DisqualifyReason), Score: p.Score,
		RecommendationReason: optStr(p.RecommendationReason), ResolvedIPs: p.ResolvedIPs,
		TcpMinMs: p.TcpMinMs, TcpAvgMs: p.TcpAvgMs, TcpJitterMs: p.TcpJitterMs,
		TlsVersion: optStr(p.TlsVersion), TlsKeyExchange: optStr(p.TlsKeyExchange), TlsAlpn: optStr(p.TlsAlpn),
		CertValid: p.CertValid, CertSanMatch: p.CertSanMatch, CertIssuer: optStr(p.CertIssuer), CertExpiry: optStr(p.CertExpiry),
		OcspStapling: p.OcspStapling, HttpStatus: p.HttpStatus, HttpRedirectCrossDomain: p.HttpRedirectCrossDomain,
		DpiStatus: optStr(p.DpiStatus), RealitySuccessRate: p.RealitySuccessRate, RealityAvgMs: p.RealityAvgMs,
		RealityThroughputKbps: p.RealityThroughputKbps, CreatedAt: nowRFC3339(),
	}
	if r.ResolvedIPs == nil {
		r.ResolvedIPs = []string{}
	}
	if id, ok := sniMap[p.Domain]; ok {
		r.SniID = strp(id)
	}
	if len(r.ResolvedIPs) > 0 {
		if info := a.ASN.Lookup(r.ResolvedIPs[0]); info != nil {
			asn := info.ASN
			r.ASN, r.ASNOrg, r.Country, r.IsCDN = &asn, strp(info.Org), strp(info.Country), info.IsCDN
		}
	}
	applyAsnScore(&r, w, foreign)
	_ = a.Store.InsertResult(r)
	return r
}

// ScanRunning reports whether a scan is in progress.
func (a *App) ScanRunning() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.scanCancel != nil
}

func (a *App) CancelScan() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.scanCancel != nil {
		a.scanCancel()
	}
}

// pickServer finds the server a scan should use: the given one, the first of
// that role when none is named, or nil for "" (the user deselected them all).
func pickServer(servers []Server, role string, id *string) (*Server, error) {
	if id != nil && *id == "" {
		return nil, nil
	}
	for i := range servers {
		if servers[i].Role == role && (id == nil || servers[i].ID == *id) {
			return &servers[i], nil
		}
	}
	if id != nil {
		return nil, errors.New("The selected server no longer exists. Pick another one.")
	}
	return nil, nil
}

// StartScan mirrors run_full_scan: it validates, creates the scan record and
// runs the pipeline in the background, publishing UiScanEvents.
func (a *App) StartScan(in ScanStartInput) (string, error) {
	a.mu.Lock()
	if a.scanCancel != nil {
		a.mu.Unlock()
		return "", errors.New("A scan is already running. Wait for it to finish or cancel it.")
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.scanCancel = cancel
	a.mu.Unlock()
	release := func() {
		a.mu.Lock()
		a.scanCancel = nil
		a.mu.Unlock()
		cancel()
	}

	settings := a.Store.Settings()
	servers := a.Store.ListServers()
	iran, err := pickServer(servers, "iran", in.IranServerID)
	if err != nil {
		release()
		return "", err
	}
	foreign, err := pickServer(servers, "foreign", in.ForeignServerID)
	if err != nil {
		release()
		return "", err
	}
	if iran == nil && !in.IncludeLocal {
		release()
		return "", errors.New("Configure an Iran VPS in Servers or enable Local mode to run a scan.")
	}

	var targets []SniRecord
	for _, s := range a.Store.ListSnis() {
		if s.IsBlacklisted {
			continue
		}
		switch in.TargetMode {
		case "favorites":
			if !s.IsFavorite {
				continue
			}
		case "category":
			if in.Category != nil && *in.Category != "all" && s.Category != *in.Category {
				continue
			}
		case "selected":
			found := false
			for _, d := range in.Domains {
				if strings.EqualFold(d, s.Domain) {
					found = true
					break
				}
			}
			if !found {
				continue
			}
		}
		targets = append(targets, s)
	}
	if len(targets) == 0 {
		release()
		return "", errors.New("No eligible SNI targets selected for scan.")
	}

	blocked := a.Store.LocallyBlocked()
	domains := make([]string, 0, len(targets))
	sniMap := map[string]string{}
	for _, t := range targets {
		domains = append(domains, t.Domain)
		sniMap[t.Domain] = t.ID
	}
	if len(blocked) > 0 {
		sort.SliceStable(domains, func(i, j int) bool { return !blocked[domains[i]] && blocked[domains[j]] })
	}
	total := int64(len(domains))
	cfgJSON, _ := json.Marshal(in)

	var iranID, foreignID *string
	if iran != nil {
		iranID = strp(iran.ID)
	}
	if foreign != nil {
		foreignID = strp(foreign.ID)
	}
	run, err := a.Store.CreateScan(iranID, foreignID, in.IncludeLocal, total, string(cfgJSON))
	if err != nil {
		release()
		return "", err
	}

	workers := settings.Workers
	if in.Workers != nil && *in.Workers > 0 {
		workers = *in.Workers
	}
	timeout := settings.TimeoutSec
	if in.TimeoutSec != nil && *in.TimeoutSec > 0 {
		timeout = *in.TimeoutSec
	}
	realityAttempts := settings.RealityAttempts
	if in.RealityAttempts != nil {
		realityAttempts = *in.RealityAttempts
	}

	go func() {
		defer release()
		a.runScan(ctx, run.ID, in, settings, iran, foreign, domains, sniMap, total, workers, timeout, realityAttempts)
	}()
	return run.ID, nil
}

func (a *App) job(domains []string, vantage string, workers, timeout, tcpAttempts, realityAttempts int,
	settings AppSettings, foreign *Server, foreignPort int, withForeign bool, hist map[string]float64) string {
	j := map[string]any{
		"domains": domains, "vantage": vantage, "workers": workers, "timeoutSec": timeout,
		"tcpAttempts": tcpAttempts, "dohUrl": settings.DohURL, "realityAttempts": realityAttempts,
		"payloadBytes": 512 * 1024, "weights": settings.Weights, "foreignPort": foreignPort,
		"realityMode": "existing_xray", "foreignHost": "", "foreignCountry": "",
	}
	if foreign != nil {
		j["realityMode"] = foreign.RealityMode
		if foreign.ASN != nil {
			j["foreignAsn"] = *foreign.ASN
		}
		if foreign.Country != nil {
			j["foreignCountry"] = *foreign.Country
		}
		if withForeign {
			j["foreignHost"] = foreign.Host
		}
	}
	if len(hist) > 0 {
		j["historicalStability"] = hist
	}
	b, _ := json.Marshal(j)
	return string(b)
}

func (a *App) runScan(ctx context.Context, scanID string, in ScanStartInput, settings AppSettings,
	iran, foreign *Server, domains []string, sniMap map[string]string, total int64,
	workers, timeout, realityAttempts int) {

	var responder *foreignResponder
	foreignPort := 443
	// Without a responder there is nothing to test the REALITY path against:
	// every domain would fail and be remembered as blocked. Skip that part.
	testPath := foreign != nil
	if foreign != nil {
		foreignPort = foreign.RealityPort
		if foreign.RealityMode == "temp_responder" {
			ev := a.scanEvent(scanID, "status", "foreign_vps")
			ev.Stage, ev.Total = strp("responder"), i64p(total)
			ev.Message = strp(fmt.Sprintf("Starting temporary TLS 1.3 responder on %s :%d...", foreign.Host, foreign.RealityPort))
			a.emitScan(ev)
			r, err := startForeignResponder(ctx, *foreign, a.creds(foreign.ID), a.ProbesDir, settings.KeepRemoteAgent)
			if err != nil {
				ev := a.scanEvent(scanID, "error", "foreign_vps")
				ev.Stage, ev.Total = strp("responder"), i64p(total)
				ev.Message = strp("REALITY path test skipped. The test responder did not start on " + foreign.Host + ": " + err.Error())
				a.emitScan(ev)
				testPath = false
			} else {
				responder = r
				foreignPort = r.Port
			}
		}
	}

	var failed *string
	// onResult returns the stored result of a "result" line, else nil.
	onResult := func(vantage, stage string, line string, completedCounts bool) *ScanResult {
		var ev probeEvent
		if json.Unmarshal([]byte(line), &ev) != nil {
			return nil
		}
		switch ev.Type {
		case "progress":
			out := a.scanEvent(scanID, "progress", vantage)
			out.Domain, out.Stage, out.Completed, out.Total = optStr(ev.Domain), optStr(ev.Stage), ev.Completed, ev.Total
			a.emitScan(out)
		case "result":
			if ev.Result == nil {
				return nil
			}
			saved := a.processProbeResult(scanID, ev.Result, sniMap, settings.Weights, foreign)
			if completedCounts && ev.Completed != nil {
				a.Store.UpdateScanProgress(scanID, *ev.Completed)
			}
			out := a.scanEvent(scanID, "result", vantage)
			out.Domain, out.Completed, out.Total, out.Result = strp(saved.Domain), ev.Completed, ev.Total, &saved
			if stage != "" {
				out.Stage = strp(stage)
			}
			a.emitScan(out)
			return &saved
		case "error":
			out := a.scanEvent(scanID, "error", vantage)
			out.Domain, out.Completed, out.Total, out.Message = optStr(ev.Domain), ev.Completed, ev.Total, optStr(ev.Message)
			a.emitScan(out)
		}
		return nil
	}

	// 1. Remote Iran server over SSH (when one is configured).
	if iran != nil && ctx.Err() == nil {
		ev := a.scanEvent(scanID, "status", "iran_vps")
		ev.Stage, ev.Completed, ev.Total = strp("deploying"), i64p(0), i64p(total)
		ev.Message = strp(fmt.Sprintf("Connecting to Iran VPS (%s) & verifying sni-probe checksum...", iran.Host))
		a.emitScan(ev)
		if msg := a.runRemoteIran(ctx, scanID, *iran, foreign, foreignPort, testPath, settings, domains, total, workers, timeout, realityAttempts, onResult); msg != "" {
			failed = strp(msg)
		}
	}

	// 2. This server as a vantage point ("local"): it sits in Iran itself.
	if in.IncludeLocal && ctx.Err() == nil {
		if _, err := os.Stat(a.LocalBin); err != nil {
			ev := a.scanEvent(scanID, "error", "local")
			ev.Stage, ev.Total = strp("local_probe"), i64p(total)
			ev.Message = strp("Probe binary missing on this server: " + a.LocalBin)
			a.emitScan(ev)
			if iran == nil {
				failed = strp("Probe binary missing on this server")
			}
		} else {
			ev := a.scanEvent(scanID, "status", "local")
			ev.Stage, ev.Completed, ev.Total = strp("local_probe"), i64p(0), i64p(total)
			if foreign == nil {
				ev.Message = strp("Running DNS/TLS/cert/HTTP checks from this server (add a foreign server for the full REALITY path test)...")
			} else {
				ev.Message = strp("Running the uTLS Chrome probe from this server...")
			}
			a.emitScan(ev)
			job := a.job(domains, "local", workers, timeout, 3, realityAttempts, settings, foreign, foreignPort, testPath, nil)
			if err := runLocalProbe(ctx, a.LocalBin, "scan", job, func(line string) { onResult("local", "", line, iran == nil) }); err != nil && ctx.Err() == nil {
				if iran == nil {
					failed = strp(err.Error())
				}
				ev := a.scanEvent(scanID, "error", "local")
				ev.Message = strp(err.Error())
				a.emitScan(ev)
			}
		}
	}

	responder.Stop()

	status := "completed"
	switch {
	case ctx.Err() != nil:
		status = "cancelled"
	case failed != nil:
		status = "failed"
	}
	_ = a.Store.FinishScan(scanID, status, failed)
	done := a.scanEvent(scanID, "done", "")
	done.Stage, done.Completed, done.Total, done.Message = strp(status), i64p(total), i64p(total), failed
	a.emitScan(done)
}

type pass1 struct {
	domain   string
	score    float64
	eligible bool
}

func isIranian(domain string, tags []string) bool {
	return strings.HasSuffix(domain, ".ir") || contains(tags, "iran")
}

// secondPass picks the domains for the REALITY path test: the best 50 foreign
// and the best 50 Iranian ones, so neither group crowds out the other.
func secondPass(p1 []pass1, iranian map[string]bool) []string {
	sort.SliceStable(p1, func(i, j int) bool { return p1[i].score > p1[j].score })
	var out []string
	n := map[bool]int{}
	for _, p := range p1 {
		if ir := iranian[p.domain]; p.eligible && n[ir] < 50 {
			n[ir]++
			out = append(out, p.domain)
		}
	}
	return out
}

// runRemoteIran runs the desktop's Iran-VPS pipeline, including the
// two-pass mode for large lists. It returns a failure message or "".
func (a *App) runRemoteIran(ctx context.Context, scanID string, iran Server, foreign *Server, foreignPort int, testPath bool,
	settings AppSettings, domains []string, total int64, workers, timeout, realityAttempts int,
	onResult func(vantage, stage, line string, completedCounts bool) *ScanResult) string {

	c, _, e := dialSSH(ctx, iran, false, a.creds(iran.ID))
	if e != nil {
		return e.Message
	}
	defer c.Close()
	bin, err := ensureRemoteProbe(c, a.ProbesDir)
	if err != nil {
		return err.Error()
	}
	if !settings.KeepRemoteAgent {
		defer cleanupRemoteProbe(c, bin)
	}

	hist := map[string]float64{}
	for _, d := range domains {
		if v, ok := a.Store.HistoricalStability(d); ok {
			hist[d] = v
		}
	}
	twoPass := len(domains) > 60 && testPath
	status := a.scanEvent(scanID, "status", "iran_vps")
	status.Completed, status.Total = i64p(0), i64p(total)
	if foreign == nil {
		status.Stage = strp("dns_tls_only")
		status.Message = strp("Running DNS/TLS/cert/HTTP/ASN checks (add a foreign server for full REALITY path testing)")
		a.emitScan(status)
	} else if twoPass {
		status.Stage = strp("pass1_quick")
		status.Message = strp(fmt.Sprintf("Pass 1/2: Quick DNS + TLS screening on %d domains...", len(domains)))
		a.emitScan(status)
	}

	var p1 []pass1
	tcp, ra := 3, realityAttempts
	if twoPass {
		tcp, ra = 1, 0
	}
	job := a.job(domains, "iran_vps", workers, timeout, tcp, ra, settings, foreign, foreignPort, testPath && !twoPass, hist)
	streamErr := runRemoteProbeStream(ctx, c, bin, "scan", job, func(line string) {
		if ctx.Err() != nil {
			return
		}
		if r := onResult("iran_vps", "", line, true); r != nil {
			p1 = append(p1, pass1{r.Domain, r.Score, r.Eligible})
		}
	})

	if streamErr == nil && twoPass && ctx.Err() == nil {
		iranian := map[string]bool{}
		for _, s := range a.Store.ListSnis() {
			iranian[s.Domain] = isIranian(s.Domain, s.Tags)
		}
		top := secondPass(p1, iranian)
		if len(top) > 0 {
			ev := a.scanEvent(scanID, "status", "iran_vps")
			ev.Stage, ev.Completed, ev.Total = strp("pass2_reality"), i64p(0), i64p(int64(len(top)))
			ev.Message = strp(fmt.Sprintf("Pass 2/2: Full REALITY path test on top %d candidates...", len(top)))
			a.emitScan(ev)
			w := workers
			if w > 8 {
				w = 8
			}
			job2 := a.job(top, "iran_vps", w, timeout, 3, realityAttempts, settings, foreign, foreignPort, true, hist)
			streamErr = runRemoteProbeStream(ctx, c, bin, "scan", job2, func(line string) {
				if ctx.Err() != nil {
					return
				}
				var ev probeEvent
				if json.Unmarshal([]byte(line), &ev) == nil && ev.Type == "result" {
					onResult("iran_vps", "pass2_reality", line, false)
				}
			})
		}
	}
	if streamErr != nil {
		return streamErr.Error()
	}
	return ""
}

func runLocalProbe(ctx context.Context, bin, sub, job string, onLine func(string)) error {
	cmd := exec.CommandContext(ctx, bin, sub)
	cmd.Stdin = strings.NewReader(job)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("Failed to start the probe on this server: %w", err)
	}
	readLines(stdout, onLine)
	if err := cmd.Wait(); err != nil && ctx.Err() == nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			return fmt.Errorf("Probe exited with code %d", exitErr.ExitCode())
		}
		return err
	}
	return nil
}

// StartDiscover mirrors run_foreign_discover: it runs on the chosen
// foreign server over SSH and streams neighbours with TLS 1.3 + h2.
func (a *App) StartDiscover(in DiscoverStartInput) error {
	if strings.TrimSpace(in.CIDR) == "" {
		return errors.New("Enter a CIDR range, e.g. 203.0.113.0/24")
	}
	settings := a.Store.Settings()
	var foreign *Server
	for _, s := range a.Store.ListServers() {
		s := s
		if s.Role != "foreign" {
			continue
		}
		if in.ServerID != nil && *in.ServerID != "" && s.ID != *in.ServerID {
			continue
		}
		foreign = &s
		break
	}
	if foreign == nil {
		return errors.New("Discover mode runs on the Foreign VPS. Please add and test a Foreign VPS first.")
	}
	a.mu.Lock()
	if a.discoverOn {
		a.mu.Unlock()
		return errors.New("A discovery is already running.")
	}
	a.discoverOn = true
	a.mu.Unlock()

	rate := settings.DiscoverRateLimit
	if in.RateLimit != nil && *in.RateLimit > 0 {
		rate = *in.RateLimit
	}
	timeout := 3
	if in.TimeoutSec != nil && *in.TimeoutSec > 0 {
		timeout = *in.TimeoutSec
	}
	go func() {
		defer func() {
			a.mu.Lock()
			a.discoverOn = false
			a.mu.Unlock()
			a.discoverEvents.publish(UiDiscoverEvent{EventType: "done"})
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
		defer cancel()
		fail := func(msg string) { a.discoverEvents.publish(UiDiscoverEvent{EventType: "error", Message: strp(msg)}) }
		c, _, e := dialSSH(ctx, *foreign, false, a.creds(foreign.ID))
		if e != nil {
			fail(e.Message)
			return
		}
		defer c.Close()
		bin, err := ensureRemoteProbe(c, a.ProbesDir)
		if err != nil {
			fail(err.Error())
			return
		}
		job, _ := json.Marshal(map[string]any{"cidr": strings.TrimSpace(in.CIDR), "rateLimit": rate, "timeoutSec": timeout, "workers": 16})
		err = runRemoteProbeStream(ctx, c, bin, "discover", string(job), func(line string) {
			var ev probeEvent
			if json.Unmarshal([]byte(line), &ev) != nil {
				return
			}
			switch ev.Type {
			case "discover":
				a.discoverEvents.publish(UiDiscoverEvent{EventType: "discover", Completed: ev.Completed, Total: ev.Total, Result: ev.DiscoverResult})
			case "progress":
				a.discoverEvents.publish(UiDiscoverEvent{EventType: "progress", Completed: ev.Completed, Total: ev.Total})
			case "error":
				a.discoverEvents.publish(UiDiscoverEvent{EventType: "error", Completed: ev.Completed, Total: ev.Total, Message: optStr(ev.Message)})
			}
		})
		if err != nil {
			fail(err.Error())
		}
		if !settings.KeepRemoteAgent {
			cleanupRemoteProbe(c, bin)
		}
	}()
	return nil
}

// RunScheduler re-scans every scheduleIntervalHours (like scheduler.rs).
func (a *App) RunScheduler(ctx context.Context) {
	last := time.Now()
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		s := a.Store.Settings()
		if s.ScheduleIntervalHours <= 0 || time.Since(last) < time.Duration(s.ScheduleIntervalHours)*time.Hour {
			continue
		}
		last = time.Now()
		w, to, ra := s.Workers, s.TimeoutSec, s.RealityAttempts
		_, _ = a.StartScan(ScanStartInput{TargetMode: "all", Workers: &w, TimeoutSec: &to, RealityAttempts: &ra, IncludeLocal: s.IncludeLocalMode})
	}
}
