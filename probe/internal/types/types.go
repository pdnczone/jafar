package types

import "github.com/snihunter/sni-probe/internal/scoring"

type ScanJob struct {
	Domains             []string           `json:"domains"`
	Vantage             string             `json:"vantage"` // "iran_vps" | "local" | "foreign_vps"
	Workers             int                `json:"workers"`
	TimeoutSec          int                `json:"timeoutSec"`
	TcpAttempts         int                `json:"tcpAttempts"`
	DohURL              string             `json:"dohUrl"`
	ForeignHost         string             `json:"foreignHost,omitempty"`
	ForeignPort         int                `json:"foreignPort,omitempty"`
	ForeignASN          *uint32            `json:"foreignAsn,omitempty"`
	ForeignCountry      string             `json:"foreignCountry,omitempty"`
	RealityMode         string             `json:"realityMode,omitempty"` // "temp_responder" | "existing_xray"
	RealityAttempts     int                `json:"realityAttempts"`
	PayloadBytes        int                `json:"payloadBytes,omitempty"`
	Weights             *scoring.Weights   `json:"weights,omitempty"`
	HistoricalStability map[string]float64 `json:"historicalStability,omitempty"`
}

type DiscoverJob struct {
	CIDR       string `json:"cidr"`
	RateLimit  int    `json:"rateLimit"` // probes per second
	TimeoutSec int    `json:"timeoutSec"`
	Workers    int    `json:"workers"`
}

type SniProbeResult struct {
	Domain                   string   `json:"domain"`
	Vantage                  string   `json:"vantage"`
	ResolvedIPs              []string `json:"resolvedIps"`
	DnsPoisoned              bool     `json:"dnsPoisoned"`
	TcpMinMs                 *float64 `json:"tcpMinMs,omitempty"`
	TcpAvgMs                 *float64 `json:"tcpAvgMs,omitempty"`
	TcpJitterMs              *float64 `json:"tcpJitterMs,omitempty"`
	TlsVersion               string   `json:"tlsVersion,omitempty"`
	TlsKeyExchange           string   `json:"tlsKeyExchange,omitempty"`
	TlsAlpn                  string   `json:"tlsAlpn,omitempty"`
	CertValid                bool     `json:"certValid"`
	CertSanMatch             bool     `json:"certSanMatch"`
	CertIssuer               string   `json:"certIssuer,omitempty"`
	CertExpiry               string   `json:"certExpiry,omitempty"`
	OcspStapling             bool     `json:"ocspStapling"`
	HttpStatus               *int     `json:"httpStatus,omitempty"`
	HttpRedirectCrossDomain  bool     `json:"httpRedirectCrossDomain"`
	DpiStatus                string   `json:"dpiStatus"` // "ok" | "rst" | "timeout" | "tls_alert" | "dns_poison" | "error"
	RealitySuccessRate       *float64 `json:"realitySuccessRate,omitempty"`
	RealityAvgMs             *float64 `json:"realityAvgMs,omitempty"`
	RealityThroughputKbps    *float64 `json:"realityThroughputKbps,omitempty"`
	Eligible                 bool     `json:"eligible"`
	DisqualifyReason         string   `json:"disqualifyReason,omitempty"`
	Score                    float64  `json:"score"`
	RecommendationReason     string   `json:"recommendationReason,omitempty"`
	Error                    string   `json:"error,omitempty"`
}

type DiscoverResult struct {
	IP         string   `json:"ip"`
	Domains    []string `json:"domains"`
	TlsVersion string   `json:"tlsVersion"`
	Alpn       string   `json:"alpn"`
	Issuer     string   `json:"issuer"`
	LatencyMs  float64  `json:"latencyMs"`
}

type ProbeEvent struct {
	Type           string          `json:"type"` // "progress" | "result" | "discover" | "responder_ready" | "error" | "done"
	Domain         string          `json:"domain,omitempty"`
	Stage          string          `json:"stage,omitempty"`
	Completed      int             `json:"completed,omitempty"`
	Total          int             `json:"total,omitempty"`
	Port           int             `json:"port,omitempty"`
	Message        string          `json:"message,omitempty"`
	Result         *SniProbeResult `json:"result,omitempty"`
	DiscoverResult *DiscoverResult `json:"discoverResult,omitempty"`
}
