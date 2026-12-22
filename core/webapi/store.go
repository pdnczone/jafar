package webapi

import (
	"bufio"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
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

// maxStoredScans bounds disk use: older scans and their results are pruned.
const maxStoredScans = 200

type serverSecret struct {
	Secret    string `json:"secret,omitempty"`
	InlineKey string `json:"inlineKey,omitempty"`
}

// historyPoint is the compact per-result record kept in memory for
// history, stability and "locally blocked" lookups.
type historyPoint struct {
	ScanID             string
	Vantage            string
	Eligible           bool
	Score              float64
	TcpAvgMs           *float64
	RealitySuccessRate *float64
	DpiStatus          string
	CreatedAt          string
}

// Store persists everything as JSON under the server's data directory.
// Secrets live in secrets.json (0600) inside the 0700 data directory,
// the server-side equivalent of the desktop OS keychain.
type Store struct {
	mu      sync.Mutex
	dir     string
	servers []Server
	secrets map[string]serverSecret
	snis    []SniRecord
	scans   []ScanRun // newest first
	history map[string][]historyPoint
	setting AppSettings
	meta    storeMeta
}

type storeMeta struct {
	SniDBSHA string `json:"sniDbSha"`
}

func nowRFC3339() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func newID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

// OpenStore loads (or creates) the store and merges the bundled SNI
// database when its content changed since the last start.
func OpenStore(dir, sniDBPath string) (*Store, error) {
	if err := os.MkdirAll(filepath.Join(dir, "results"), 0o700); err != nil {
		return nil, err
	}
	s := &Store{dir: dir, secrets: map[string]serverSecret{}, history: map[string][]historyPoint{}, setting: DefaultSettings()}
	if err := s.readJSON("servers.json", &s.servers); err != nil {
		return nil, err
	}
	if err := s.readJSON("secrets.json", &s.secrets); err != nil {
		return nil, err
	}
	if err := s.readJSON("snis.json", &s.snis); err != nil {
		return nil, err
	}
	if err := s.readJSON("scans.json", &s.scans); err != nil {
		return nil, err
	}
	if err := s.readJSON("settings.json", &s.setting); err != nil {
		return nil, err
	}
	if err := s.readJSON("meta.json", &s.meta); err != nil {
		return nil, err
	}
	if s.secrets == nil {
		s.secrets = map[string]serverSecret{}
	}
	// Scans left "running" by a crash or restart can never finish now.
	changed := false
	for i := range s.scans {
		if s.scans[i].Status == "running" || s.scans[i].Status == "pending" {
			s.scans[i].Status = "failed"
			s.scans[i].ErrorMessage = strp("Interrupted: the server restarted during this scan")
			s.scans[i].FinishedAt = strp(nowRFC3339())
			changed = true
		}
	}
	if changed {
		if err := s.writeJSON("scans.json", s.scans, 0o600); err != nil {
			return nil, err
		}
	}
	s.loadHistory()
	if sniDBPath != "" {
		if raw, err := os.ReadFile(sniDBPath); err == nil {
			sum := sha256.Sum256(raw)
			sha := hex.EncodeToString(sum[:])
			if sha != s.meta.SniDBSHA {
				if _, err := s.UpsertSniDB(raw); err != nil {
					return nil, fmt.Errorf("bundled SNI database: %w", err)
				}
				s.mu.Lock()
				s.meta.SniDBSHA = sha
				err := s.writeJSON("meta.json", s.meta, 0o600)
				s.mu.Unlock()
				if err != nil {
					return nil, err
				}
			}
		}
	}
	return s, nil
}

func (s *Store) readJSON(name string, v any) error {
	b, err := os.ReadFile(filepath.Join(s.dir, name))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if len(strings.TrimSpace(string(b))) == 0 {
		return nil
	}
	if err := json.Unmarshal(b, v); err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	return nil
}

// writeJSON writes atomically (temp file + rename). Caller holds s.mu.
func (s *Store) writeJSON(name string, v any, perm os.FileMode) error {
	b, err := json.MarshalIndent(v, "", " ")
	if err != nil {
		return err
	}
	tmp := filepath.Join(s.dir, name+".tmp")
	if err := os.WriteFile(tmp, b, perm); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(s.dir, name))
}

func (s *Store) resultsPath(scanID string) string {
	return filepath.Join(s.dir, "results", filepath.Base(scanID)+".jsonl")
}

func (s *Store) loadHistory() {
	for _, sc := range s.scans {
		for _, r := range s.readResults(sc.ID) {
			s.addHistory(r)
		}
	}
}

func (s *Store) addHistory(r ScanResult) {
	dpi := ""
	if r.DpiStatus != nil {
		dpi = *r.DpiStatus
	}
	p := historyPoint{
		ScanID: r.ScanID, Vantage: r.Vantage, Eligible: r.Eligible, Score: r.Score,
		TcpAvgMs: r.TcpAvgMs, RealitySuccessRate: r.RealitySuccessRate, DpiStatus: dpi, CreatedAt: r.CreatedAt,
	}
	// A two-pass scan tests its best domains twice; the second result replaces
	// the first instead of counting as another scan.
	pts := s.history[r.Domain]
	for i := range pts {
		if pts[i].ScanID == p.ScanID && pts[i].Vantage == p.Vantage {
			pts[i] = p
			return
		}
	}
	s.history[r.Domain] = append(pts, p)
}

// readResults returns one result per domain and vantage: the file is
// append-only, and the second pass of a scan re-tests its best domains.
func (s *Store) readResults(scanID string) []ScanResult {
	f, err := os.Open(s.resultsPath(scanID))
	if err != nil {
		return nil
	}
	defer f.Close()
	var out []ScanResult
	at := map[[2]string]int{}
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64<<10), 4<<20)
	for sc.Scan() {
		var r ScanResult
		if json.Unmarshal(sc.Bytes(), &r) != nil {
			continue
		}
		k := [2]string{r.Domain, r.Vantage}
		if i, ok := at[k]; ok {
			out[i] = r
			continue
		}
		at[k] = len(out)
		out = append(out, r)
	}
	return out
}

// ---- Settings ----

func (s *Store) Settings() AppSettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.setting
}

func (s *Store) SaveSettings(v AppSettings) error {
	if v.Workers < 1 || v.Workers > 64 {
		return errors.New("workers must be between 1 and 64")
	}
	if v.TimeoutSec < 1 || v.TimeoutSec > 60 {
		return errors.New("timeout must be between 1 and 60 seconds")
	}
	if v.RealityAttempts < 0 || v.RealityAttempts > 50 {
		return errors.New("REALITY attempts must be between 0 and 50")
	}
	if v.ScheduleIntervalHours < 0 {
		v.ScheduleIntervalHours = 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.setting = v
	return s.writeJSON("settings.json", s.setting, 0o600)
}

// ---- Servers ----

func (s *Store) withSecretFlag(sv Server) Server {
	sec := s.secrets[sv.ID]
	sv.HasSecret = sec.Secret != "" || sec.InlineKey != ""
	return sv
}

func (s *Store) ListServers() []Server {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Server, 0, len(s.servers))
	for _, sv := range s.servers {
		out = append(out, s.withSecretFlag(sv))
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Role != out[j].Role {
			return out[i].Role == "iran"
		}
		return out[i].CreatedAt < out[j].CreatedAt
	})
	return out
}

func (s *Store) GetServer(id string) (Server, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, sv := range s.servers {
		if sv.ID == id {
			return s.withSecretFlag(sv), true
		}
	}
	return Server{}, false
}

func (s *Store) ServerSecrets(id string) (secret, inlineKey string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sec := s.secrets[id]
	return sec.Secret, sec.InlineKey
}

func normalizeServerInput(in ServerInput) (ServerInput, error) {
	in.Role = strings.ToLower(strings.TrimSpace(in.Role))
	if in.Role != "iran" && in.Role != "foreign" {
		return in, errors.New("Server role must be 'iran' or 'foreign'")
	}
	in.AuthType = strings.ToLower(strings.TrimSpace(in.AuthType))
	if in.AuthType != "key" && in.AuthType != "password" {
		return in, errors.New("Auth type must be 'key' or 'password'")
	}
	in.Host = strings.TrimSpace(in.Host)
	in.Username = strings.TrimSpace(in.Username)
	if in.Host == "" || in.Username == "" {
		return in, errors.New("Host and username are required")
	}
	if in.Port <= 0 || in.Port > 65535 {
		in.Port = 22
	}
	return in, nil
}

// SaveServer creates or updates a server and stores its secrets.
func (s *Store) SaveServer(in ServerInput) (Server, error) {
	in, err := normalizeServerInput(in)
	if err != nil {
		return Server{}, err
	}
	mode := "temp_responder"
	if in.RealityMode != nil && (*in.RealityMode == "temp_responder" || *in.RealityMode == "existing_xray") {
		mode = *in.RealityMode
	}
	port := 443
	if in.RealityPort != nil && *in.RealityPort > 0 && *in.RealityPort <= 65535 {
		port = *in.RealityPort
	}
	var keyPath *string
	if in.KeyPath != nil && strings.TrimSpace(*in.KeyPath) != "" {
		keyPath = strp(strings.TrimSpace(*in.KeyPath))
	}
	now := nowRFC3339()

	s.mu.Lock()
	defer s.mu.Unlock()
	id := ""
	if in.ID != nil {
		id = strings.TrimSpace(*in.ID)
	}
	idx := -1
	for i, sv := range s.servers {
		if id != "" && sv.ID == id {
			idx = i
		}
	}
	if idx >= 0 {
		sv := &s.servers[idx]
		sv.Name, sv.Role, sv.Host, sv.Port = strings.TrimSpace(in.Name), in.Role, in.Host, in.Port
		sv.Username, sv.AuthType, sv.KeyPath = in.Username, in.AuthType, keyPath
		sv.RealityMode, sv.RealityPort, sv.UpdatedAt = mode, port, now
	} else {
		if id == "" {
			id = newID()
		}
		s.servers = append(s.servers, Server{
			ID: id, Name: strings.TrimSpace(in.Name), Role: in.Role, Host: in.Host, Port: in.Port,
			Username: in.Username, AuthType: in.AuthType, KeyPath: keyPath,
			RealityMode: mode, RealityPort: port, CreatedAt: now, UpdatedAt: now,
		})
		idx = len(s.servers) - 1
	}
	sec := s.secrets[id]
	if in.Secret != nil && *in.Secret != "" {
		sec.Secret = *in.Secret
	}
	if in.InlineKey != nil && strings.TrimSpace(*in.InlineKey) != "" {
		sec.InlineKey = strings.TrimSpace(*in.InlineKey)
	}
	if sec != (serverSecret{}) {
		s.secrets[id] = sec
	}
	if err := s.writeJSON("servers.json", s.servers, 0o600); err != nil {
		return Server{}, err
	}
	if err := s.writeJSON("secrets.json", s.secrets, 0o600); err != nil {
		return Server{}, err
	}
	return s.withSecretFlag(s.servers[idx]), nil
}

func (s *Store) DeleteServer(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.servers[:0]
	for _, sv := range s.servers {
		if sv.ID != id {
			out = append(out, sv)
		}
	}
	s.servers = out
	delete(s.secrets, id)
	if err := s.writeJSON("servers.json", s.servers, 0o600); err != nil {
		return err
	}
	return s.writeJSON("secrets.json", s.secrets, 0o600)
}

// UpdateConnectionMeta mirrors update_server_connection_meta: only
// non-nil values overwrite, and the last-connected time is refreshed.
func (s *Store) UpdateConnectionMeta(id string, fp, alg *string, asn *uint32, org, country *string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := nowRFC3339()
	for i := range s.servers {
		sv := &s.servers[i]
		if sv.ID != id {
			continue
		}
		if fp != nil {
			sv.HostKeyFingerprint = fp
		}
		if alg != nil {
			sv.HostKeyAlgorithm = alg
		}
		if asn != nil {
			sv.ASN = asn
		}
		if org != nil {
			sv.Org = org
		}
		if country != nil {
			sv.Country = country
		}
		sv.LastConnectedAt = strp(now)
		sv.UpdatedAt = now
	}
	return s.writeJSON("servers.json", s.servers, 0o600)
}

func (s *Store) ResetTofu(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.servers {
		if s.servers[i].ID == id {
			s.servers[i].HostKeyFingerprint = nil
			s.servers[i].HostKeyAlgorithm = nil
			s.servers[i].UpdatedAt = nowRFC3339()
		}
	}
	return s.writeJSON("servers.json", s.servers, 0o600)
}

// ---- SNI library ----

func normalizeDomain(raw string) string {
	d := strings.TrimSpace(raw)
	d = strings.TrimPrefix(d, "https://")
	d = strings.TrimPrefix(d, "http://")
	if i := strings.IndexAny(d, "/?#"); i >= 0 {
		d = d[:i]
	}
	return strings.ToLower(strings.TrimSpace(d))
}

func (s *Store) ListSnis() []SniRecord {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := append([]SniRecord{}, s.snis...)
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.IsFavorite != b.IsFavorite {
			return a.IsFavorite
		}
		if a.IsBlacklisted != b.IsBlacklisted {
			return !a.IsBlacklisted
		}
		return a.Domain < b.Domain
	})
	return out
}

func (s *Store) hasDomainLocked(d string) bool {
	for _, r := range s.snis {
		if r.Domain == d {
			return true
		}
	}
	return false
}

func (s *Store) AddSni(in SniInput) (SniRecord, error) {
	d := normalizeDomain(in.Domain)
	if d == "" || !strings.Contains(d, ".") {
		return SniRecord{}, errors.New("Please enter a valid domain name (e.g. www.microsoft.com)")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.hasDomainLocked(d) {
		return SniRecord{}, fmt.Errorf("Domain '%s' already exists in the SNI library", d)
	}
	now := nowRFC3339()
	rec := SniRecord{
		ID: newID(), Domain: d, Category: strings.TrimSpace(in.Category), Provider: strings.TrimSpace(in.Provider),
		ASN: in.ASN, Notes: deref(in.Notes), Source: derefOr(in.Source, "user"), Tags: nonNilTags(in.Tags),
		CreatedAt: now, UpdatedAt: now,
	}
	s.snis = append(s.snis, rec)
	return rec, s.writeJSON("snis.json", s.snis, 0o600)
}

func (s *Store) BulkImportSnis(items []SniInput) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := nowRFC3339()
	n := 0
	for _, in := range items {
		d := normalizeDomain(in.Domain)
		if d == "" || !strings.Contains(d, ".") || s.hasDomainLocked(d) {
			continue
		}
		cat := strings.TrimSpace(in.Category)
		if cat == "" {
			cat = "imported"
		}
		prov := strings.TrimSpace(in.Provider)
		if prov == "" {
			prov = "Imported"
		}
		s.snis = append(s.snis, SniRecord{
			ID: newID(), Domain: d, Category: cat, Provider: prov, ASN: in.ASN, Notes: deref(in.Notes),
			Source: derefOr(in.Source, "imported"), Tags: nonNilTags(in.Tags), CreatedAt: now, UpdatedAt: now,
		})
		n++
	}
	if n == 0 {
		return 0, nil
	}
	return n, s.writeJSON("snis.json", s.snis, 0o600)
}

func (s *Store) updateSni(id string, fn func(*SniRecord)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.snis {
		if s.snis[i].ID == id {
			fn(&s.snis[i])
			s.snis[i].UpdatedAt = nowRFC3339()
			return s.writeJSON("snis.json", s.snis, 0o600)
		}
	}
	return nil
}

func (s *Store) SetSniFlags(id string, fav, black *bool) error {
	return s.updateSni(id, func(r *SniRecord) {
		if fav != nil {
			r.IsFavorite = *fav
		}
		if black != nil {
			r.IsBlacklisted = *black
		}
	})
}

func (s *Store) UpdateSniTags(id string, tags []string) error {
	return s.updateSni(id, func(r *SniRecord) { r.Tags = nonNilTags(tags) })
}

func (s *Store) DeleteSni(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.snis[:0]
	for _, r := range s.snis {
		if r.ID != id {
			out = append(out, r)
		}
	}
	s.snis = out
	return s.writeJSON("snis.json", s.snis, 0o600)
}

// UpsertSniDB inserts entries of an sni-db.json file that are not in the
// library yet (same rules as upsert_sni_db_json in the desktop app).
func (s *Store) UpsertSniDB(raw []byte) (int, error) {
	var file struct {
		Entries []struct {
			Domain   string   `json:"domain"`
			Category string   `json:"category"`
			Provider *string  `json:"provider"`
			Country  *string  `json:"country"`
			ASN      *uint32  `json:"asn"`
			Tags     []string `json:"tags"`
			Source   *string  `json:"source"`
			Issuer   *string  `json:"issuer"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		return 0, fmt.Errorf("Invalid sni-db.json: %w", err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := nowRFC3339()
	n := 0
	for _, e := range file.Entries {
		d := normalizeDomain(e.Domain)
		if d == "" || s.hasDomainLocked(d) {
			continue
		}
		tags := nonNilTags(e.Tags)
		if e.Country != nil {
			tag := "foreign"
			if *e.Country == "IR" {
				tag = "iran"
			}
			if !contains(tags, tag) {
				tags = append(tags, tag)
			}
		}
		notes := "Verified TLS 1.3 + X25519 + h2"
		if e.Country != nil && *e.Country == "IR" {
			notes = "Iranian domain (TLS 1.3 + X25519 + h2 verified). Useful for Iran-relay tunnels; for direct setups REALITY dest is dialed from abroad so foreign domains usually score higher."
			if contains(tags, "iran-only") {
				notes = "Iranian domain that does not answer from abroad. Only a scan from Iran shows whether it works, and a foreign server cannot use it as its REALITY dest."
			}
		} else if e.Issuer != nil && *e.Issuer != "" {
			notes = fmt.Sprintf("Verified TLS 1.3 + X25519 + h2 (CA: %s)", *e.Issuer)
		}
		s.snis = append(s.snis, SniRecord{
			ID: newID(), Domain: d, Category: e.Category, Provider: deref(e.Provider), ASN: e.ASN,
			Notes: notes, Source: derefOr(e.Source, "sni-db"), Tags: tags, CreatedAt: now, UpdatedAt: now,
		})
		n++
	}
	if n == 0 {
		return 0, nil
	}
	return n, s.writeJSON("snis.json", s.snis, 0o600)
}

// ---- Scans & results ----

func (s *Store) CreateScan(iranID, foreignID *string, includeLocal bool, total int64, cfg string) (ScanRun, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	run := ScanRun{
		ID: newID(), IranServerID: iranID, ForeignServerID: foreignID, IncludeLocal: includeLocal,
		Status: "running", TotalTargets: total, ConfigJSON: cfg, StartedAt: nowRFC3339(),
	}
	s.scans = append([]ScanRun{run}, s.scans...)
	if len(s.scans) > maxStoredScans {
		for _, old := range s.scans[maxStoredScans:] {
			_ = os.Remove(s.resultsPath(old.ID))
			s.dropHistoryLocked(old.ID)
		}
		s.scans = s.scans[:maxStoredScans]
	}
	return run, s.writeJSON("scans.json", s.scans, 0o600)
}

func (s *Store) dropHistoryLocked(scanID string) {
	for d, pts := range s.history {
		out := pts[:0]
		for _, p := range pts {
			if p.ScanID != scanID {
				out = append(out, p)
			}
		}
		if len(out) == 0 {
			delete(s.history, d)
		} else {
			s.history[d] = out
		}
	}
}

func (s *Store) UpdateScanProgress(id string, completed int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.scans {
		if s.scans[i].ID == id && completed > s.scans[i].CompletedTargets {
			s.scans[i].CompletedTargets = completed
		}
	}
	// Progress is cheap to lose on a crash; it is written at finish.
}

func (s *Store) FinishScan(id, status string, errMsg *string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.scans {
		if s.scans[i].ID == id {
			s.scans[i].Status = status
			s.scans[i].ErrorMessage = errMsg
			s.scans[i].FinishedAt = strp(nowRFC3339())
		}
	}
	return s.writeJSON("scans.json", s.scans, 0o600)
}

func (s *Store) InsertResult(r ScanResult) error {
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := os.OpenFile(s.resultsPath(r.ScanID), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := f.Write(append(b, '\n')); err != nil {
		return err
	}
	s.addHistory(r)
	return nil
}

func (s *Store) ListScans() []ScanRun {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := len(s.scans)
	if n > 50 {
		n = 50
	}
	out := append([]ScanRun{}, s.scans[:n]...)
	passed := map[[2]string]int64{} // scan, vantage -> passed domains
	remote := map[string]bool{}     // scans with results from an Iran server
	for _, pts := range s.history {
		for _, p := range pts {
			if p.Vantage == "iran_vps" {
				remote[p.ScanID] = true
			}
			if p.Eligible {
				passed[[2]string{p.ScanID, p.Vantage}]++
			}
		}
	}
	for i := range out {
		vantage := "local"
		if remote[out[i].ID] {
			vantage = "iran_vps"
		}
		n := passed[[2]string{out[i].ID, vantage}]
		out[i].PassedTargets = &n
	}
	return out
}

// ScanResults returns results ordered like the desktop query:
// eligible first, then score, then domain.
func (s *Store) ScanResults(scanID string) []ScanResult {
	s.mu.Lock()
	out := s.readResults(scanID)
	s.mu.Unlock()
	if out == nil {
		out = []ScanResult{}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Eligible != b.Eligible {
			return a.Eligible
		}
		if a.Score != b.Score {
			return a.Score > b.Score
		}
		return a.Domain < b.Domain
	})
	return out
}

func (s *Store) scanStartedAt(id string) string {
	for _, sc := range s.scans {
		if sc.ID == id {
			return sc.StartedAt
		}
	}
	return ""
}

// DomainHistory: Iran-server points for one domain, or this machine's own
// when no Iran server ever tested it. Oldest first, max 30.
func (s *Store) DomainHistory(domain string) []DomainStabilityPoint {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []DomainStabilityPoint{}
	vantage := "local"
	for _, p := range s.history[domain] {
		if p.Vantage == "iran_vps" {
			vantage = p.Vantage
			break
		}
	}
	for _, p := range s.history[domain] {
		if p.Vantage != vantage {
			continue
		}
		out = append(out, DomainStabilityPoint{
			ScanID: p.ScanID, StartedAt: s.scanStartedAt(p.ScanID), Score: p.Score, Eligible: p.Eligible,
			TcpAvgMs: p.TcpAvgMs, RealitySuccessRate: p.RealitySuccessRate,
		})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].StartedAt < out[j].StartedAt })
	if len(out) > 30 {
		out = out[len(out)-30:] // the latest 30, oldest first
	}
	return out
}

// HistoricalStability: pass rate (0-100) of the last 10 Iran-vantage results.
func (s *Store) HistoricalStability(domain string) (float64, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var pts []historyPoint
	for _, p := range s.history[domain] {
		if p.Vantage == "iran_vps" {
			pts = append(pts, p)
		}
	}
	if len(pts) == 0 {
		return 0, false
	}
	sort.SliceStable(pts, func(i, j int) bool { return pts[i].CreatedAt > pts[j].CreatedAt })
	if len(pts) > 10 {
		pts = pts[:10]
	}
	pass := 0
	for _, p := range pts {
		if p.Eligible {
			pass++
		}
	}
	return float64(pass) / float64(len(pts)) * 100, true
}

// LocallyBlocked: domains whose latest Iran-side result shows an SNI block
// (reset, timeout or 0% REALITY) with no successful result since.
func (s *Store) LocallyBlocked() map[string]bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := map[string]bool{}
	for d, pts := range s.history {
		var latest *historyPoint
		for i := range pts {
			p := &pts[i]
			if p.Vantage != "iran_vps" && p.Vantage != "local" {
				continue
			}
			if latest == nil || p.CreatedAt > latest.CreatedAt {
				latest = p
			}
		}
		if latest == nil || latest.Eligible {
			continue
		}
		zeroReality := latest.RealitySuccessRate != nil && *latest.RealitySuccessRate == 0
		if latest.DpiStatus == "rst" || latest.DpiStatus == "timeout" || zeroReality {
			out[d] = true
		}
	}
	return out
}

func (s *Store) Dashboard() DashboardSummary {
	servers := s.ListServers()
	snis := s.ListSnis()
	scans := s.ListScans()
	sum := DashboardSummary{TopResults: []ScanResult{}}
	sum.TotalSnis = int64(len(snis))
	for _, r := range snis {
		if r.IsFavorite {
			sum.FavoriteSnis++
		}
		if r.IsBlacklisted {
			sum.BlacklistedSnis++
		}
	}
	s.mu.Lock()
	sum.TotalScans = int64(len(s.scans))
	s.mu.Unlock()
	for i := range servers {
		sv := servers[i]
		if sv.Role == "iran" && sum.IranServer == nil {
			sum.IranServer = &sv
		}
		if sv.Role == "foreign" && sum.ForeignServer == nil {
			sum.ForeignServer = &sv
		}
	}
	if len(scans) > 0 {
		last := scans[0]
		sum.LastScan = &last
		for _, r := range s.ScanResults(last.ID) {
			if r.Eligible && len(sum.TopResults) < 10 {
				sum.TopResults = append(sum.TopResults, r)
			}
		}
	}
	return sum
}

// ---- helpers ----

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func derefOr(p *string, def string) string {
	if p == nil || *p == "" {
		return def
	}
	return *p
}

func nonNilTags(t []string) []string {
	if t == nil {
		return []string{}
	}
	return t
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}
