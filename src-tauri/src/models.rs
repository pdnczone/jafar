use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub id: String,
    pub name: String,
    pub role: String, // "iran" | "foreign"
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: String, // "key" | "password"
    pub key_path: Option<String>,
    pub has_secret: bool,
    pub host_key_fingerprint: Option<String>,
    pub host_key_algorithm: Option<String>,
    pub reality_mode: String, // "temp_responder" | "existing_xray"
    pub reality_port: u16,
    pub asn: Option<u32>,
    pub org: Option<String>,
    pub country: Option<String>,
    pub last_connected_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInput {
    pub id: Option<String>,
    pub name: String,
    pub role: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: String,
    pub key_path: Option<String>,
    #[serde(default)]
    pub inline_key: Option<String>, // pasted private key PEM; stored only in OS keychain, never on disk
    pub secret: Option<String>, // password or key passphrase; stored only in OS keychain
    pub reality_mode: Option<String>,
    pub reality_port: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SniRecord {
    pub id: String,
    pub domain: String,
    pub category: String,
    pub provider: String,
    pub asn: Option<u32>,
    pub notes: String,
    pub source: String,
    pub tags: Vec<String>,
    pub is_favorite: bool,
    pub is_blacklisted: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SniInput {
    pub domain: String,
    pub category: String,
    pub provider: String,
    pub asn: Option<u32>,
    pub notes: Option<String>,
    pub source: Option<String>,
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanRun {
    pub id: String,
    pub iran_server_id: Option<String>,
    pub foreign_server_id: Option<String>,
    pub include_local: bool,
    pub status: String,
    pub total_targets: i64,
    pub completed_targets: i64,
    /// Domains that passed, seen from the Iran server (else from this PC).
    #[serde(default)]
    pub passed_targets: i64,
    pub config_json: String,
    pub error_message: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub id: String,
    pub scan_id: String,
    pub sni_id: Option<String>,
    pub domain: String,
    pub vantage: String, // "iran_vps" | "local" | "foreign_vps"
    pub eligible: bool,
    pub disqualify_reason: Option<String>,
    pub score: f64,
    pub recommendation_reason: Option<String>,
    pub resolved_ips: Vec<String>,
    pub asn: Option<u32>,
    pub asn_org: Option<String>,
    pub country: Option<String>,
    pub is_cdn: bool,
    pub tcp_min_ms: Option<f64>,
    pub tcp_avg_ms: Option<f64>,
    pub tcp_jitter_ms: Option<f64>,
    pub tls_version: Option<String>,
    pub tls_key_exchange: Option<String>,
    pub tls_alpn: Option<String>,
    pub cert_valid: bool,
    pub cert_san_match: bool,
    pub cert_issuer: Option<String>,
    pub cert_expiry: Option<String>,
    pub ocsp_stapling: bool,
    pub http_status: Option<i64>,
    pub http_redirect_cross_domain: bool,
    pub dpi_status: Option<String>,
    pub reality_success_rate: Option<f64>,
    pub reality_avg_ms: Option<f64>,
    pub reality_throughput_kbps: Option<f64>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoringWeights {
    pub reality_success: f64,
    pub latency_jitter: f64,
    pub asn_proximity: f64,
    pub non_cdn: f64,
    pub no_redirect: f64,
    pub stability: f64,
}

impl Default for ScoringWeights {
    fn default() -> Self {
        Self {
            reality_success: 35.0,
            latency_jitter: 20.0,
            asn_proximity: 15.0,
            non_cdn: 12.0,
            no_redirect: 8.0,
            stability: 10.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,        // "dark" | "light"
    pub language: String,     // "en" | "fa"
    pub doh_url: String,
    pub workers: u32,
    pub timeout_sec: u32,
    pub reality_attempts: u32,
    pub keep_remote_agent: bool,
    pub include_local_mode: bool,
    pub discover_rate_limit: u32,
    #[serde(default)]
    pub schedule_interval_hours: u32, // 0 = disabled, 1, 6, 24
    #[serde(default)]
    pub asn_api_fallback: bool,
    pub weights: ScoringWeights,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "dark".to_string(),
            language: "en".to_string(),
            doh_url: "https://cloudflare-dns.com/dns-query".to_string(),
            workers: 12,
            timeout_sec: 6,
            reality_attempts: 5,
            keep_remote_agent: true,
            include_local_mode: true,
            discover_rate_limit: 20,
            schedule_interval_hours: 0,
            asn_api_fallback: false,
            weights: ScoringWeights::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStartInput {
    pub target_mode: String, // "all" | "favorites" | "category" | "selected"
    pub category: Option<String>,
    #[serde(default)]
    pub domains: Option<Vec<String>>,
    pub workers: Option<u32>,
    pub timeout_sec: Option<u32>,
    pub reality_attempts: Option<u32>,
    pub include_local: bool,
    /// Which servers to use: None = the first one of that role, "" = none.
    #[serde(default)]
    pub iran_server_id: Option<String>,
    #[serde(default)]
    pub foreign_server_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverStartInput {
    pub cidr: String,
    pub rate_limit: Option<u32>,
    pub timeout_sec: Option<u32>,
    #[serde(default)]
    pub server_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainStabilityPoint {
    pub scan_id: String,
    pub started_at: String,
    pub score: f64,
    pub eligible: bool,
    pub tcp_avg_ms: Option<f64>,
    pub reality_success_rate: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSummary {
    pub total_snis: i64,
    pub favorite_snis: i64,
    pub blacklisted_snis: i64,
    pub total_scans: i64,
    pub iran_server: Option<Server>,
    pub foreign_server: Option<Server>,
    pub last_scan: Option<ScanRun>,
    pub top_results: Vec<ScanResult>,
}
