// Package webapi is the /api/v1 backend of the Linux server (jafar-server).
// It serves the same React UI as the desktop app (web build, httpClient.ts)
// and mirrors the desktop Rust backend (src-tauri/src): same JSON shapes,
// same scan pipeline, same probe binary and SSH behaviour.
package webapi

// JSON shapes match src/lib/types.ts and src-tauri/src/models.rs exactly.

type Server struct {
	ID                 string  `json:"id"`
	Name               string  `json:"name"`
	Role               string  `json:"role"` // "iran" | "foreign"
	Host               string  `json:"host"`
	Port               int     `json:"port"`
	Username           string  `json:"username"`
	AuthType           string  `json:"authType"` // "key" | "password"
	KeyPath            *string `json:"keyPath"`
	HasSecret          bool    `json:"hasSecret"`
	HostKeyFingerprint *string `json:"hostKeyFingerprint"`
	HostKeyAlgorithm   *string `json:"hostKeyAlgorithm"`
	RealityMode        string  `json:"realityMode"` // "temp_responder" | "existing_xray"
	RealityPort        int     `json:"realityPort"`
	ASN                *uint32 `json:"asn"`
	Org                *string `json:"org"`
	Country            *string `json:"country"`
	LastConnectedAt    *string `json:"lastConnectedAt"`
	CreatedAt          string  `json:"createdAt"`
	UpdatedAt          string  `json:"updatedAt"`
}

type ServerInput struct {
	ID          *string `json:"id"`
	Name        string  `json:"name"`
	Role        string  `json:"role"`
	Host        string  `json:"host"`
	Port        int     `json:"port"`
	Username    string  `json:"username"`
	AuthType    string  `json:"authType"`
	KeyPath     *string `json:"keyPath"`
	InlineKey   *string `json:"inlineKey"`
	Secret      *string `json:"secret"`
	RealityMode *string `json:"realityMode"`
	RealityPort *int    `json:"realityPort"`
}

type SshTestResponse struct {
	Status              string  `json:"status"` // ok | tofu_challenge | host_key_changed | error
	Fingerprint         *string `json:"fingerprint"`
	Algorithm           *string `json:"algorithm"`
	ExpectedFingerprint *string `json:"expectedFingerprint"`
	RemoteArch          *string `json:"remoteArch"`
	FailedStage         *string `json:"failedStage"`
	ErrorCode           *string `json:"errorCode"`
	Message             string  `json:"message"`
}

type VerifyAndSaveResponse struct {
	Test   SshTestResponse `json:"test"`
	Server *Server         `json:"server"`
}

type SniRecord struct {
	ID            string   `json:"id"`
	Domain        string   `json:"domain"`
	Category      string   `json:"category"`
	Provider      string   `json:"provider"`
	ASN           *uint32  `json:"asn"`
	Notes         string   `json:"notes"`
	Source        string   `json:"source"`
	Tags          []string `json:"tags"`
	IsFavorite    bool     `json:"isFavorite"`
	IsBlacklisted bool     `json:"isBlacklisted"`
	CreatedAt     string   `json:"createdAt"`
	UpdatedAt     string   `json:"updatedAt"`
}

type SniInput struct {
	Domain   string   `json:"domain"`
	Category string   `json:"category"`
	Provider string   `json:"provider"`
	ASN      *uint32  `json:"asn"`
	Notes    *string  `json:"notes"`
	Source   *string  `json:"source"`
	Tags     []string `json:"tags"`
}

type ScanRun struct {
	ID               string  `json:"id"`
	IranServerID     *string `json:"iranServerId"`
	ForeignServerID  *string `json:"foreignServerId"`
	IncludeLocal     bool    `json:"includeLocal"`
	Status           string  `json:"status"`
	TotalTargets     int64   `json:"totalTargets"`
	CompletedTargets int64   `json:"completedTargets"`
	PassedTargets    *int64  `json:"passedTargets,omitempty"` // filled by ListScans
	ConfigJSON       string  `json:"configJson"`
	ErrorMessage     *string `json:"errorMessage"`
	StartedAt        string  `json:"startedAt"`
	FinishedAt       *string `json:"finishedAt"`
}

type ScanResult struct {
	ID                      string   `json:"id"`
	ScanID                  string   `json:"scanId"`
	SniID                   *string  `json:"sniId"`
	Domain                  string   `json:"domain"`
	Vantage                 string   `json:"vantage"`
	Eligible                bool     `json:"eligible"`
	DisqualifyReason        *string  `json:"disqualifyReason"`
	Score                   float64  `json:"score"`
	RecommendationReason    *string  `json:"recommendationReason"`
	ResolvedIPs             []string `json:"resolvedIps"`
	ASN                     *uint32  `json:"asn"`
	ASNOrg                  *string  `json:"asnOrg"`
	Country                 *string  `json:"country"`
	IsCDN                   bool     `json:"isCdn"`
	TcpMinMs                *float64 `json:"tcpMinMs"`
	TcpAvgMs                *float64 `json:"tcpAvgMs"`
	TcpJitterMs             *float64 `json:"tcpJitterMs"`
	TlsVersion              *string  `json:"tlsVersion"`
	TlsKeyExchange          *string  `json:"tlsKeyExchange"`
	TlsAlpn                 *string  `json:"tlsAlpn"`
	CertValid               bool     `json:"certValid"`
	CertSanMatch            bool     `json:"certSanMatch"`
	CertIssuer              *string  `json:"certIssuer"`
	CertExpiry              *string  `json:"certExpiry"`
	OcspStapling            bool     `json:"ocspStapling"`
	HttpStatus              *int64   `json:"httpStatus"`
	HttpRedirectCrossDomain bool     `json:"httpRedirectCrossDomain"`
	DpiStatus               *string  `json:"dpiStatus"`
	RealitySuccessRate      *float64 `json:"realitySuccessRate"`
	RealityAvgMs            *float64 `json:"realityAvgMs"`
	RealityThroughputKbps   *float64 `json:"realityThroughputKbps"`
	CreatedAt               string   `json:"createdAt"`
}

type ScoringWeights struct {
	RealitySuccess float64 `json:"realitySuccess"`
	LatencyJitter  float64 `json:"latencyJitter"`
	ASNProximity   float64 `json:"asnProximity"`
	NonCDN         float64 `json:"nonCdn"`
	NoRedirect     float64 `json:"noRedirect"`
	Stability      float64 `json:"stability"`
}

type AppSettings struct {
	Theme                 string         `json:"theme"`
	Language              string         `json:"language"`
	DohURL                string         `json:"dohUrl"`
	Workers               int            `json:"workers"`
	TimeoutSec            int            `json:"timeoutSec"`
	RealityAttempts       int            `json:"realityAttempts"`
	KeepRemoteAgent       bool           `json:"keepRemoteAgent"`
	IncludeLocalMode      bool           `json:"includeLocalMode"`
	DiscoverRateLimit     int            `json:"discoverRateLimit"`
	ScheduleIntervalHours int            `json:"scheduleIntervalHours"`
	ASNAPIFallback        bool           `json:"asnApiFallback"`
	Weights               ScoringWeights `json:"weights"`
}

// DefaultSettings matches AppSettings::default() in models.rs.
func DefaultSettings() AppSettings {
	return AppSettings{
		Theme:                 "dark",
		Language:              "en",
		DohURL:                "https://cloudflare-dns.com/dns-query",
		Workers:               12,
		TimeoutSec:            6,
		RealityAttempts:       5,
		KeepRemoteAgent:       true,
		IncludeLocalMode:      true,
		DiscoverRateLimit:     20,
		ScheduleIntervalHours: 0,
		ASNAPIFallback:        false,
		Weights: ScoringWeights{
			RealitySuccess: 35,
			LatencyJitter:  20,
			ASNProximity:   15,
			NonCDN:         12,
			NoRedirect:     8,
			Stability:      10,
		},
	}
}

type ScanStartInput struct {
	TargetMode      string   `json:"targetMode"` // all | favorites | category | selected
	Category        *string  `json:"category"`
	Domains         []string `json:"domains"`
	Workers         *int     `json:"workers"`
	TimeoutSec      *int     `json:"timeoutSec"`
	RealityAttempts *int     `json:"realityAttempts"`
	IncludeLocal    bool     `json:"includeLocal"`
	// Which servers to use: absent = the first one of that role, "" = none.
	IranServerID    *string `json:"iranServerId"`
	ForeignServerID *string `json:"foreignServerId"`
}

type UiScanEvent struct {
	ScanID    string      `json:"scanId"`
	EventType string      `json:"eventType"` // status | progress | result | error | done
	Vantage   *string     `json:"vantage"`
	Domain    *string     `json:"domain"`
	Stage     *string     `json:"stage"`
	Completed *int64      `json:"completed"`
	Total     *int64      `json:"total"`
	Message   *string     `json:"message"`
	Result    *ScanResult `json:"result"`
}

type DiscoverStartInput struct {
	CIDR       string  `json:"cidr"`
	RateLimit  *int    `json:"rateLimit"`
	TimeoutSec *int    `json:"timeoutSec"`
	ServerID   *string `json:"serverId"`
}

type DiscoverProbeResult struct {
	IP         string   `json:"ip"`
	Domains    []string `json:"domains"`
	TlsVersion string   `json:"tlsVersion"`
	Alpn       string   `json:"alpn"`
	Issuer     string   `json:"issuer"`
	LatencyMs  float64  `json:"latencyMs"`
}

type UiDiscoverEvent struct {
	EventType string               `json:"eventType"` // progress | discover | error | done
	Completed *int64               `json:"completed"`
	Total     *int64               `json:"total"`
	Message   *string              `json:"message"`
	Result    *DiscoverProbeResult `json:"result"`
}

type DomainStabilityPoint struct {
	ScanID             string   `json:"scanId"`
	StartedAt          string   `json:"startedAt"`
	Score              float64  `json:"score"`
	Eligible           bool     `json:"eligible"`
	TcpAvgMs           *float64 `json:"tcpAvgMs"`
	RealitySuccessRate *float64 `json:"realitySuccessRate"`
}

type DashboardSummary struct {
	TotalSnis       int64        `json:"totalSnis"`
	FavoriteSnis    int64        `json:"favoriteSnis"`
	BlacklistedSnis int64        `json:"blacklistedSnis"`
	TotalScans      int64        `json:"totalScans"`
	IranServer      *Server      `json:"iranServer"`
	ForeignServer   *Server      `json:"foreignServer"`
	LastScan        *ScanRun     `json:"lastScan"`
	TopResults      []ScanResult `json:"topResults"`
}

// probeEvent / probeResult are the JSON lines printed by the Go probe
// (probe/internal/types). Field names follow that package.
type probeEvent struct {
	Type           string               `json:"type"`
	Domain         string               `json:"domain"`
	Stage          string               `json:"stage"`
	Completed      *int64               `json:"completed"`
	Total          *int64               `json:"total"`
	Port           *int                 `json:"port"`
	Message        string               `json:"message"`
	Result         *probeResult         `json:"result"`
	DiscoverResult *DiscoverProbeResult `json:"discoverResult"`
}

type probeResult struct {
	Domain                  string   `json:"domain"`
	Vantage                 string   `json:"vantage"`
	ResolvedIPs             []string `json:"resolvedIps"`
	TcpMinMs                *float64 `json:"tcpMinMs"`
	TcpAvgMs                *float64 `json:"tcpAvgMs"`
	TcpJitterMs             *float64 `json:"tcpJitterMs"`
	TlsVersion              string   `json:"tlsVersion"`
	TlsKeyExchange          string   `json:"tlsKeyExchange"`
	TlsAlpn                 string   `json:"tlsAlpn"`
	CertValid               bool     `json:"certValid"`
	CertSanMatch            bool     `json:"certSanMatch"`
	CertIssuer              string   `json:"certIssuer"`
	CertExpiry              string   `json:"certExpiry"`
	OcspStapling            bool     `json:"ocspStapling"`
	HttpStatus              *int64   `json:"httpStatus"`
	HttpRedirectCrossDomain bool     `json:"httpRedirectCrossDomain"`
	DpiStatus               string   `json:"dpiStatus"`
	RealitySuccessRate      *float64 `json:"realitySuccessRate"`
	RealityAvgMs            *float64 `json:"realityAvgMs"`
	RealityThroughputKbps   *float64 `json:"realityThroughputKbps"`
	Eligible                bool     `json:"eligible"`
	DisqualifyReason        string   `json:"disqualifyReason"`
	Score                   float64  `json:"score"`
	RecommendationReason    string   `json:"recommendationReason"`
}

func strp(s string) *string { return &s }

func optStr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func i64p(v int64) *int64 { return &v }
