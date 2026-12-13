use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SniProbeResult {
    pub domain: String,
    #[serde(default = "default_vantage")]
    pub vantage: String,
    #[serde(default)]
    pub resolved_ips: Vec<String>,
    #[serde(default)]
    pub dns_poisoned: bool,
    pub tcp_min_ms: Option<f64>,
    pub tcp_avg_ms: Option<f64>,
    pub tcp_jitter_ms: Option<f64>,
    pub tls_version: Option<String>,
    pub tls_key_exchange: Option<String>,
    pub tls_alpn: Option<String>,
    #[serde(default)]
    pub cert_valid: bool,
    #[serde(default)]
    pub cert_san_match: bool,
    pub cert_issuer: Option<String>,
    pub cert_expiry: Option<String>,
    #[serde(default)]
    pub ocsp_stapling: bool,
    pub http_status: Option<i64>,
    #[serde(default)]
    pub http_redirect_cross_domain: bool,
    #[serde(default)]
    pub dpi_status: Option<String>,
    pub reality_success_rate: Option<f64>,
    pub reality_avg_ms: Option<f64>,
    pub reality_throughput_kbps: Option<f64>,
    #[serde(default)]
    pub eligible: bool,
    pub disqualify_reason: Option<String>,
    #[serde(default)]
    pub score: f64,
    pub recommendation_reason: Option<String>,
    pub error: Option<String>,
}

fn default_vantage() -> String {
    "iran_vps".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverProbeResult {
    pub ip: String,
    pub domains: Vec<String>,
    pub tls_version: String,
    pub alpn: String,
    pub issuer: String,
    pub latency_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeEvent {
    #[serde(rename = "type")]
    pub event_type: String,
    pub domain: Option<String>,
    pub stage: Option<String>,
    pub completed: Option<i64>,
    pub total: Option<i64>,
    pub port: Option<u16>,
    pub message: Option<String>,
    pub result: Option<SniProbeResult>,
    pub discover_result: Option<DiscoverProbeResult>,
}

pub fn parse_probe_line(line: &str) -> Result<ProbeEvent, String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Err("empty line".to_string());
    }
    serde_json::from_str::<ProbeEvent>(trimmed)
        .map_err(|e| format!("Failed to parse probe JSONL line: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_result_event_line() {
        let line = r#"{"type":"result","domain":"www.microsoft.com","completed":1,"total":10,"result":{"domain":"www.microsoft.com","vantage":"iran_vps","resolvedIps":["23.45.67.89"],"tcpMinMs":12.4,"tcpAvgMs":14.2,"tcpJitterMs":1.1,"tlsVersion":"TLS 1.3","tlsKeyExchange":"X25519","tlsAlpn":"h2","certValid":true,"certSanMatch":true,"certIssuer":"Microsoft Azure RSA TLS Issuing CA","certExpiry":"2027-01-01T00:00:00Z","ocspStapling":true,"httpStatus":200,"httpRedirectCrossDomain":false,"dpiStatus":"ok","realitySuccessRate":100.0,"realityAvgMs":42.5,"realityThroughputKbps":18500.0}}"#;
        let ev = parse_probe_line(line).expect("should parse");
        assert_eq!(ev.event_type, "result");
        let res = ev.result.expect("result payload");
        assert_eq!(res.domain, "www.microsoft.com");
        assert_eq!(res.tls_version.as_deref(), Some("TLS 1.3"));
        assert_eq!(res.reality_success_rate, Some(100.0));
        assert!(res.cert_valid && res.cert_san_match);
    }

    #[test]
    fn parses_responder_ready_and_discover_events() {
        let ready = parse_probe_line(r#"{"type":"responder_ready","port":8443}"#).unwrap();
        assert_eq!(ready.event_type, "responder_ready");
        assert_eq!(ready.port, Some(8443));

        let disc = parse_probe_line(
            r#"{"type":"discover","completed":5,"total":254,"discoverResult":{"ip":"1.2.3.4","domains":["a.example.com"],"tlsVersion":"TLS 1.3","alpn":"h2","issuer":"Let's Encrypt","latencyMs":9.5}}"#,
        )
        .unwrap();
        assert_eq!(disc.event_type, "discover");
        assert_eq!(disc.discover_result.unwrap().domains[0], "a.example.com");
    }

    #[test]
    fn rejects_malformed_jsonl() {
        assert!(parse_probe_line("not json").is_err());
        assert!(parse_probe_line("   ").is_err());
    }
}
