use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use hmac::{Hmac, Mac};
use rand::rngs::OsRng;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use uuid::Uuid;

use crate::keychain;

type HmacSha256 = Hmac<Sha256>;

const HASHEM_KEY_NAME: &str = "hashem-device-ed25519";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HashemConnection {
    pub status: String, // "connected" | "disconnected" | "cert_changed"
    pub panel_url: String,
    pub device_id: String,
    pub device_name: String,
    pub role: String,
    pub panel_version: String,
    pub cert_fingerprint: String,
    #[serde(default = "default_trust_mode")]
    pub trust_mode: String, // "pin" | "webpki" | "localhost_http"
    #[serde(default)]
    pub new_cert_fingerprint: Option<String>,
    pub last_sync: i64,
    pub disconnect_reason: Option<String>,
}

fn default_trust_mode() -> String {
    "pin".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HashemPairResponse {
    pub status: String, // "tofu_challenge" | "paired" | "error"
    pub cert_fingerprint: Option<String>,
    pub webpki_valid: Option<bool>,
    pub connection: Option<HashemConnection>,
    pub error_code: Option<String>,
    pub message: Option<String>,
}

fn conn_file(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(dir) = app.path().app_data_dir() {
        return dir.join("hashem-connection.json");
    }
    PathBuf::from("hashem-connection.json")
}

fn load_conn(app: &tauri::AppHandle) -> Option<HashemConnection> {
    let p = conn_file(app);
    let raw = std::fs::read_to_string(p).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_conn(app: &tauri::AppHandle, c: &HashemConnection) -> Result<(), String> {
    let p = conn_file(app);
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let data = serde_json::to_string_pretty(c).map_err(|e| e.to_string())?;
    std::fs::write(p, data).map_err(|e| e.to_string())
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Computes `SHA256:XX:XX:...` over the raw DER bytes of a leaf X.509 certificate.
/// Matches Hashem's `certDERFingerprint()` byte-for-byte.
pub fn cert_der_fingerprint(der: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(der);
    let digest = hasher.finalize();
    let hex_parts: Vec<String> = digest.iter().map(|b| format!("{:02X}", b)).collect();
    format!("SHA256:{}", hex_parts.join(":"))
}

pub fn normalize_fingerprint(fp: &str) -> String {
    fp.trim().to_uppercase().replace(' ', "")
}

pub fn compute_pair_client_hmac(code: &str, pub_b64: &str, cert_fp: &str) -> String {
    let mut mac =
        HmacSha256::new_from_slice(code.trim().as_bytes()).expect("HMAC accepts any key size");
    mac.update(pub_b64.trim().as_bytes());
    mac.update(cert_fp.trim().as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

pub fn compute_pair_server_hmac(code: &str, device_id: &str, panel_version: &str) -> String {
    let mut mac =
        HmacSha256::new_from_slice(code.trim().as_bytes()).expect("HMAC accepts any key size");
    mac.update(b"hashem");
    mac.update(device_id.as_bytes());
    mac.update(panel_version.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

fn ct_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn is_localhost_host(host: &str) -> bool {
    matches!(host, "127.0.0.1" | "localhost" | "::1" | "[::1]")
}

/// Validates the panel URL. Refuses plain `http://` for any non-localhost host.
pub fn validate_panel_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let url = reqwest::Url::parse(trimmed).map_err(|_| {
        "INVALID_URL:Enter a full panel URL starting with https://".to_string()
    })?;
    match url.scheme() {
        "https" => Ok(url),
        "http" => {
            let host = url.host_str().unwrap_or("");
            if is_localhost_host(host) {
                Ok(url)
            } else {
                Err("HTTP_NOT_ALLOWED:Plain HTTP is not allowed for remote panels. In Hashem, open Settings → Connected apps and click \"Turn on HTTPS for apps\" first.".to_string())
            }
        }
        _ => Err("INVALID_URL:Only https:// panel URLs are supported.".to_string()),
    }
}

fn ensure_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// Custom rustls verifier used ONLY during Step 1 (certificate probe) before any
/// pairing code or credentials are transmitted. Captures the leaf cert DER and
/// checks whether standard WebPKI roots trust it.
#[derive(Debug)]
struct CaptureCertVerifier {
    captured_fp: Arc<Mutex<Option<String>>>,
    webpki_ok: Arc<Mutex<bool>>,
}

impl ServerCertVerifier for CaptureCertVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let fp = cert_der_fingerprint(end_entity.as_ref());
        if let Ok(mut guard) = self.captured_fp.lock() {
            *guard = Some(fp);
        }
        // Check if standard WebPKI trusts this certificate for this hostname.
        let mut root_store = rustls::RootCertStore::empty();
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        if let Ok(webpki_verifier) =
            rustls::client::WebPkiServerVerifier::builder_with_provider(
                Arc::new(root_store),
                Arc::new(rustls::crypto::ring::default_provider()),
            )
            .build()
        {
            let valid = webpki_verifier
                .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)
                .is_ok();
            if let Ok(mut guard) = self.webpki_ok.lock() {
                *guard = valid;
            }
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(
            message,
            cert,
            dss,
            &rustls::crypto::ring::default_provider().signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(
            message,
            cert,
            dss,
            &rustls::crypto::ring::default_provider().signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// Strict pinned leaf-certificate verifier used for Step 2 (pairing) and EVERY
/// subsequent request. Rejects any certificate whose DER SHA-256 differs from
/// `expected_fp`.
#[derive(Debug)]
struct PinnedCertVerifier {
    expected_fp: String,
    observed_mismatch: Arc<Mutex<Option<String>>>,
}

impl ServerCertVerifier for PinnedCertVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let got = cert_der_fingerprint(end_entity.as_ref());
        if normalize_fingerprint(&got) == normalize_fingerprint(&self.expected_fp) {
            Ok(ServerCertVerified::assertion())
        } else {
            if let Ok(mut guard) = self.observed_mismatch.lock() {
                *guard = Some(got.clone());
            }
            Err(rustls::Error::General(format!("CERT_PIN_MISMATCH:{}", got)))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(
            message,
            cert,
            dss,
            &rustls::crypto::ring::default_provider().signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(
            message,
            cert,
            dss,
            &rustls::crypto::ring::default_provider().signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// Step 1: perform a TLS handshake to read the leaf certificate fingerprint
/// without sending any HTTP request or pairing code.
pub async fn probe_server_cert(url: &reqwest::Url) -> Result<(String, bool), String> {
    ensure_crypto_provider();
    let host = url
        .host_str()
        .ok_or_else(|| "Panel URL is missing a host".to_string())?;
    let port = url.port_or_known_default().unwrap_or(443);

    let captured_fp = Arc::new(Mutex::new(None));
    let webpki_ok = Arc::new(Mutex::new(false));
    let verifier = Arc::new(CaptureCertVerifier {
        captured_fp: captured_fp.clone(),
        webpki_ok: webpki_ok.clone(),
    });

    let tls_cfg = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|e| format!("TLS config error: {}", e))?
    .dangerous()
    .with_custom_certificate_verifier(verifier)
    .with_no_client_auth();

    let server_name = ServerName::try_from(host.to_string())
        .map_err(|_| format!("Invalid TLS host name: {}", host))?;

    let addr = format!("{}:{}", host, port);
    let tcp = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        TcpStream::connect(&addr),
    )
    .await
    .map_err(|_| "Timed out reaching Hashem panel (check IP, port, and firewall)".to_string())?
    .map_err(|e| format!("Could not reach Hashem panel: {}", e))?;

    let connector = TlsConnector::from(Arc::new(tls_cfg));
    tokio::time::timeout(
        std::time::Duration::from_secs(10),
        connector.connect(server_name, tcp),
    )
    .await
    .map_err(|_| "TLS handshake timed out".to_string())?
    .map_err(|e| format!("TLS handshake failed: {}", e))?;

    let fp = captured_fp
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .ok_or_else(|| "Server presented no TLS certificate".to_string())?;
    let valid_ca = webpki_ok.lock().map(|g| *g).unwrap_or(false);
    Ok((fp, valid_ca))
}

pub fn build_verified_http_client(
    trust_mode: &str,
    expected_fp: &str,
) -> Result<(reqwest::Client, Arc<Mutex<Option<String>>>), String> {
    ensure_crypto_provider();
    let observed_mismatch = Arc::new(Mutex::new(None));
    if trust_mode == "localhost_http" {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|e| format!("HTTP client error: {}", e))?;
        return Ok((client, observed_mismatch));
    }
    if trust_mode == "webpki" {
        let mut root_store = rustls::RootCertStore::empty();
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let tls_cfg = rustls::ClientConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("TLS config error: {}", e))?
        .with_root_certificates(root_store)
        .with_no_client_auth();

        let client = reqwest::Client::builder()
            .use_preconfigured_tls(tls_cfg)
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|e| format!("HTTP client error: {}", e))?;
        return Ok((client, observed_mismatch));
    }

    // Default: strict leaf-DER pin verifier (no danger_accept_invalid_certs)
    let verifier = Arc::new(PinnedCertVerifier {
        expected_fp: expected_fp.to_string(),
        observed_mismatch: observed_mismatch.clone(),
    });
    let tls_cfg = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|e| format!("TLS config error: {}", e))?
    .dangerous()
    .with_custom_certificate_verifier(verifier)
    .with_no_client_auth();

    let client = reqwest::Client::builder()
        .use_preconfigured_tls(tls_cfg)
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;
    Ok((client, observed_mismatch))
}

pub fn signed_headers(
    device_id: &str,
    priv_b64: &str,
    method: &str,
    path: &str,
    body: &[u8],
) -> Result<[(String, String); 4], String> {
    let key_bytes = B64
        .decode(priv_b64.trim())
        .map_err(|_| "Corrupt device key in keychain".to_string())?;
    let arr: [u8; 32] = key_bytes
        .try_into()
        .map_err(|_| "Invalid Ed25519 key length".to_string())?;
    let signing_key = SigningKey::from_bytes(&arr);
    let ts = now_unix().to_string();
    let nonce = Uuid::new_v4().to_string();
    let mut hasher = Sha256::new();
    hasher.update(body);
    let body_hash = hex::encode(hasher.finalize());
    let msg = format!("{}\n{}\n{}\n{}\n{}", method, path, body_hash, ts, nonce);
    let sig = signing_key.sign(msg.as_bytes());
    Ok([
        ("X-App-Device".into(), device_id.to_string()),
        ("X-App-Timestamp".into(), ts),
        ("X-App-Nonce".into(), nonce),
        ("X-App-Signature".into(), B64.encode(sig.to_bytes())),
    ])
}

#[tauri::command]
pub fn hashem_get_connection(app: tauri::AppHandle) -> Option<HashemConnection> {
    load_conn(&app)
}

#[tauri::command]
pub async fn hashem_pair(
    app: tauri::AppHandle,
    panel_url: String,
    code: String,
    device_name: String,
    trust_cert_fp: Option<String>,
    trust_mode: Option<String>,
) -> Result<HashemPairResponse, String> {
    let url = match validate_panel_url(&panel_url) {
        Ok(u) => u,
        Err(e) => {
            let (ec, msg) = if let Some(rest) = e.strip_prefix("HTTP_NOT_ALLOWED:") {
                ("http_not_allowed", rest.to_string())
            } else {
                ("invalid_url", e.trim_start_matches("INVALID_URL:").to_string())
            };
            return Ok(HashemPairResponse {
                status: "error".into(),
                cert_fingerprint: None,
                webpki_valid: None,
                connection: None,
                error_code: Some(ec.into()),
                message: Some(msg),
            });
        }
    };

    let base = url.as_str().trim_end_matches('/').to_string();
    let is_https = url.scheme() == "https";

    // Step 1: If HTTPS and user hasn't confirmed the fingerprint yet, probe cert ONLY.
    if is_https && trust_cert_fp.as_deref().unwrap_or("").trim().is_empty() {
        let (fp, webpki_valid) = probe_server_cert(&url).await?;
        return Ok(HashemPairResponse {
            status: "tofu_challenge".into(),
            cert_fingerprint: Some(fp),
            webpki_valid: Some(webpki_valid),
            connection: None,
            error_code: None,
            message: None,
        });
    }

    if code.trim().is_empty() {
        return Ok(HashemPairResponse {
            status: "error".into(),
            cert_fingerprint: None,
            webpki_valid: None,
            connection: None,
            error_code: Some("invalid_code".into()),
            message: Some("Pairing code is required.".into()),
        });
    }

    let eff_fp = if is_https {
        normalize_fingerprint(trust_cert_fp.as_deref().unwrap_or(""))
    } else {
        String::new()
    };
    let eff_mode = if !is_https {
        "localhost_http".to_string()
    } else if trust_mode.as_deref() == Some("webpki") {
        "webpki".to_string()
    } else {
        "pin".to_string()
    };

    let signing_key = SigningKey::generate(&mut OsRng);
    let pub_b64 = B64.encode(signing_key.verifying_key().to_bytes());
    let priv_b64 = B64.encode(signing_key.to_bytes());
    let code_hmac = compute_pair_client_hmac(&code, &pub_b64, &eff_fp);

    let (client, observed_mismatch) = build_verified_http_client(&eff_mode, &eff_fp)?;
    let pair_url = format!("{}/api/apps/pair", base);
    let resp = match client
        .post(&pair_url)
        .json(&serde_json::json!({
            "code_hmac": code_hmac,
            "device_name": if device_name.trim().is_empty() { "Jafar Desktop" } else { device_name.trim() },
            "os": format!("{}/{}", std::env::consts::OS, std::env::consts::ARCH),
            "public_key": pub_b64,
        }))
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            if let Some(new_fp) = observed_mismatch.lock().ok().and_then(|g| g.clone()) {
                return Ok(HashemPairResponse {
                    status: "error".into(),
                    cert_fingerprint: Some(new_fp),
                    webpki_valid: None,
                    connection: None,
                    error_code: Some("cert_mismatch".into()),
                    message: Some(
                        "Server certificate changed during pairing. Re-verify the fingerprint."
                            .into(),
                    ),
                });
            }
            return Err(format!("Could not reach Hashem panel: {}", e));
        }
    };

    let status = resp.status();
    let body: serde_json::Value = resp
        .json()
        .await
        .unwrap_or_else(|_| serde_json::json!({"message": "Unexpected response from Hashem"}));

    if !status.is_success() {
        let err_code = if status.as_u16() == 404 {
            "hashem_too_old"
        } else if status.as_u16() == 429 {
            "pair_locked"
        } else {
            "invalid_code"
        };
        let msg = if status.as_u16() == 404 {
            "This Hashem panel is too old for app pairing. Update Hashem to v3.4.0 or newer."
                .to_string()
        } else {
            body.get("message")
                .or_else(|| body.get("error"))
                .and_then(|v| v.as_str())
                .unwrap_or("Pairing failed")
                .to_string()
        };
        return Ok(HashemPairResponse {
            status: "error".into(),
            cert_fingerprint: None,
            webpki_valid: None,
            connection: None,
            error_code: Some(err_code.into()),
            message: Some(msg),
        });
    }

    let device_id = body
        .get("device_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing device_id in pair response".to_string())?
        .to_string();
    let role = body
        .get("role")
        .and_then(|v| v.as_str())
        .unwrap_or("admin")
        .to_string();
    let panel_version = body
        .get("panel_version")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let server_hmac = body
        .get("server_hmac")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    // Mutual authentication: verify Hashem proved knowledge of the pairing code.
    let expected_server_hmac = compute_pair_server_hmac(&code, &device_id, &panel_version);
    if !ct_eq(server_hmac, &expected_server_hmac) {
        return Ok(HashemPairResponse {
            status: "error".into(),
            cert_fingerprint: None,
            webpki_valid: None,
            connection: None,
            error_code: Some("server_hmac_mismatch".into()),
            message: Some(
                "Panel response failed mutual authentication check. Pairing aborted.".into(),
            ),
        });
    }

    keychain::set_named_secret(HASHEM_KEY_NAME, &priv_b64)?;

    let conn = HashemConnection {
        status: "connected".into(),
        panel_url: base,
        device_id,
        device_name: if device_name.trim().is_empty() {
            "Jafar Desktop".into()
        } else {
            device_name.trim().into()
        },
        role,
        panel_version,
        cert_fingerprint: eff_fp,
        trust_mode: eff_mode,
        new_cert_fingerprint: None,
        last_sync: now_unix(),
        disconnect_reason: None,
    };
    save_conn(&app, &conn)?;
    Ok(HashemPairResponse {
        status: "paired".into(),
        cert_fingerprint: Some(conn.cert_fingerprint.clone()),
        webpki_valid: None,
        connection: Some(conn),
        error_code: None,
        message: None,
    })
}

/// Re-pins a new certificate fingerprint after the user explicitly compares old vs new.
#[tauri::command]
pub fn hashem_trust_new_cert(
    app: tauri::AppHandle,
    new_fingerprint: String,
) -> Result<HashemConnection, String> {
    let mut conn = load_conn(&app).ok_or_else(|| "Not connected to Hashem".to_string())?;
    conn.cert_fingerprint = normalize_fingerprint(&new_fingerprint);
    conn.new_cert_fingerprint = None;
    conn.status = "connected".into();
    conn.disconnect_reason = None;
    save_conn(&app, &conn)?;
    Ok(conn)
}

/// Generic signed HTTP request to the paired Hashem panel using the pinned TLS client.
#[tauri::command]
pub async fn hashem_signed_request(
    app: tauri::AppHandle,
    method: String,
    api_path: String,
    body_json: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let mut conn = load_conn(&app).ok_or_else(|| "Not connected to Hashem".to_string())?;
    if conn.status == "cert_changed" {
        return Err(format!(
            "CERT_CHANGED:{}|{}",
            conn.cert_fingerprint,
            conn.new_cert_fingerprint.as_deref().unwrap_or("")
        ));
    }
    let priv_b64 = keychain::get_named_secret(HASHEM_KEY_NAME)?
        .ok_or_else(|| "Device key missing from OS keychain".to_string())?;

    let clean_path = if api_path.starts_with('/') {
        api_path
    } else {
        format!("/{}", api_path)
    };
    let full_url = format!("{}{}", conn.panel_url.trim_end_matches('/'), clean_path);
    let parsed = reqwest::Url::parse(&full_url).map_err(|e| e.to_string())?;
    let body_bytes = match &body_json {
        Some(v) => serde_json::to_vec(v).map_err(|e| e.to_string())?,
        None => Vec::new(),
    };
    let upper_method = method.to_uppercase();
    let hdrs = signed_headers(
        &conn.device_id,
        &priv_b64,
        &upper_method,
        parsed.path(),
        &body_bytes,
    )?;

    let (client, observed_mismatch) =
        build_verified_http_client(&conn.trust_mode, &conn.cert_fingerprint)?;
    let req_method = reqwest::Method::from_bytes(upper_method.as_bytes())
        .map_err(|e| format!("Invalid HTTP method: {}", e))?;
    let mut req = client.request(req_method, &full_url);
    for (k, v) in hdrs {
        req = req.header(k, v);
    }
    if body_json.is_some() {
        req = req
            .header("Content-Type", "application/json")
            .body(body_bytes);
    }

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            if let Some(new_fp) = observed_mismatch.lock().ok().and_then(|g| g.clone()) {
                conn.status = "cert_changed".into();
                conn.new_cert_fingerprint = Some(new_fp.clone());
                conn.disconnect_reason = Some("Panel TLS certificate changed".into());
                let _ = save_conn(&app, &conn);
                return Err(format!("CERT_CHANGED:{}|{}", conn.cert_fingerprint, new_fp));
            }
            return Err(format!("Failed reaching Hashem: {}", e));
        }
    };

    let status_code = resp.status().as_u16();
    if status_code == 401 {
        conn.status = "disconnected".into();
        conn.disconnect_reason = Some("Device was revoked in Hashem".into());
        let _ = save_conn(&app, &conn);
        return Err("Disconnected: this device was revoked in Hashem.".into());
    }
    let val: serde_json::Value = resp
        .json()
        .await
        .unwrap_or_else(|_| serde_json::json!({ "status": status_code }));
    if !(200..300).contains(&status_code) {
        let code = val
            .get("code")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let msg = val
            .get("message")
            .or_else(|| val.get("error"))
            .and_then(|v| v.as_str())
            .unwrap_or("Request failed");
        if !code.is_empty() {
            return Err(format!("{}: {}", code, msg));
        }
        return Err(format!("HTTP {}: {}", status_code, msg));
    }

    conn.status = "connected".into();
    conn.last_sync = now_unix();
    conn.disconnect_reason = None;
    let _ = save_conn(&app, &conn);
    Ok(val)
}

#[tauri::command]
pub async fn hashem_fetch_fleet(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    hashem_signed_request(app, "GET".into(), "/api/app/fleet".into(), None).await
}

#[tauri::command]
pub async fn hashem_disconnect(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(conn) = load_conn(&app) {
        if let Ok(Some(priv_b64)) = keychain::get_named_secret(HASHEM_KEY_NAME) {
            let full_url = format!("{}/api/app/disconnect", conn.panel_url.trim_end_matches('/'));
            if let Ok(parsed) = reqwest::Url::parse(&full_url) {
                if let Ok(hdrs) =
                    signed_headers(&conn.device_id, &priv_b64, "POST", parsed.path(), b"{}")
                {
                    if let Ok((client, _)) =
                        build_verified_http_client(&conn.trust_mode, &conn.cert_fingerprint)
                    {
                        let mut req = client.post(&full_url).body("{}");
                        for (k, v) in hdrs {
                            req = req.header(k, v);
                        }
                        let _ = req.send().await;
                    }
                }
            }
        }
    }
    let _ = keychain::delete_named_secret(HASHEM_KEY_NAME);
    let _ = std::fs::remove_file(conn_file(&app));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::pki_types::PrivateKeyDer;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio_rustls::TlsAcceptor;

    fn make_self_signed(cn: &str) -> (CertificateDer<'static>, PrivateKeyDer<'static>, String) {
        let cert = rcgen::generate_simple_self_signed(vec![cn.to_string(), "127.0.0.1".to_string()])
            .expect("generate self-signed cert");
        let der = cert.cert.der().clone();
        let fp = cert_der_fingerprint(der.as_ref());
        let key = PrivateKeyDer::Pkcs8(cert.key_pair.serialize_der().into());
        (der, key, fp)
    }

    async fn spawn_https_once(
        cert: CertificateDer<'static>,
        key: PrivateKeyDer<'static>,
        body: &'static str,
    ) -> u16 {
        ensure_crypto_provider();
        let cfg = rustls::ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert], key)
        .unwrap();
        let acceptor = TlsAcceptor::from(Arc::new(cfg));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            for _ in 0..3 {
                if let Ok((tcp, _)) = listener.accept().await {
                    if let Ok(mut tls) = acceptor.accept(tcp).await {
                        let mut buf = [0u8; 1024];
                        let _ = tls.read(&mut buf).await;
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = tls.write_all(resp.as_bytes()).await;
                        let _ = tls.shutdown().await;
                    }
                }
            }
        });
        port
    }

    #[test]
    fn test_http_non_localhost_refused() {
        let err = validate_panel_url("http://185.141.104.22:7070/abc").unwrap_err();
        assert!(err.starts_with("HTTP_NOT_ALLOWED:"), "got {}", err);
        assert!(validate_panel_url("http://127.0.0.1:17071/abc").is_ok());
        assert!(validate_panel_url("https://185.141.104.22:7443/abc").is_ok());
    }

    #[test]
    fn test_pair_hmac_binding_rejects_swapped_key() {
        let code = "hpair_ABCD1234-EF567890";
        let fp = "SHA256:00:11:22";
        let mac_a = compute_pair_client_hmac(code, "pubkey-A", fp);
        let mac_b = compute_pair_client_hmac(code, "pubkey-B", fp);
        let mac_wrong_fp = compute_pair_client_hmac(code, "pubkey-A", "SHA256:FF:EE:DD");
        assert_ne!(mac_a, mac_b);
        assert_ne!(mac_a, mac_wrong_fp);
        assert_eq!(mac_a.len(), 64);
    }

    #[tokio::test]
    async fn test_pin_cert_a_accepts_a_rejects_b() {
        let (cert_a, key_a, fp_a) = make_self_signed("panel-a.local");
        let (cert_b, key_b, fp_b) = make_self_signed("panel-b.local");
        assert_ne!(fp_a, fp_b);

        let port_a = spawn_https_once(cert_a, key_a, r#"{"ok":true}"#).await;
        let port_b = spawn_https_once(cert_b, key_b, r#"{"ok":true}"#).await;

        // Probe server A returns exact DER fingerprint fp_a
        let url_a = reqwest::Url::parse(&format!("https://127.0.0.1:{}/api/health", port_a)).unwrap();
        let (probed_fp, webpki_ok) = probe_server_cert(&url_a).await.expect("probe A");
        assert_eq!(probed_fp, fp_a);
        assert!(!webpki_ok, "self-signed cert must not pass WebPKI");

        // Pinned client for fp_a succeeds against server A
        let (client_a, mismatch_a) = build_verified_http_client("pin", &fp_a).unwrap();
        let resp = client_a.get(url_a.as_str()).send().await.expect("pinned A should succeed");
        assert!(resp.status().is_success());
        assert!(mismatch_a.lock().unwrap().is_none());

        // Same pinned client for fp_a MUST reject server B and record fp_b
        let url_b = format!("https://127.0.0.1:{}/api/health", port_b);
        let res_b = client_a.get(&url_b).send().await;
        assert!(res_b.is_err(), "pinned client for cert A must reject cert B");
        let observed = mismatch_a.lock().unwrap().clone();
        assert_eq!(observed.as_deref(), Some(fp_b.as_str()));
    }
}
