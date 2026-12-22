//! The link to a Hashem panel: Jafar signs in the way a browser does (user
//! name, password and, when it is on, the second factor) and keeps only the
//! session, in the OS keychain, never the password. Nothing has to be installed
//! or enabled in Hashem. The web panel does the same in core/webapi/hashem.go;
//! what is asked of Hashem is decided in src/lib/hashem.ts.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

use crate::keychain;

const SESSION_NAME: &str = "hashem-session";
/// What versions up to 1.1 kept; removed at the next sign-in.
const OLD_DEVICE_KEY: &str = "hashem-device-ed25519";
const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// A changed tunnel restarts before Hashem answers.
const WRITE_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HashemConnection {
    pub status: String, // "connected" | "disconnected" | "cert_changed"
    pub panel_url: String,
    #[serde(default)]
    pub username: String,
    pub cert_fingerprint: String,
    #[serde(default)]
    pub new_cert_fingerprint: Option<String>,
    pub trust_mode: String, // "pin" | "webpki" | "localhost_http"
    pub last_sync: i64,
}

#[derive(Serialize, Deserialize)]
struct Session {
    session: String,
    csrf: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HashemLoginResult {
    pub status: String, // "connected" | "confirm_cert" | "error"
    pub cert_fingerprint: Option<String>,
    pub error_code: Option<String>,
    pub message: Option<String>,
    pub connection: Option<HashemConnection>,
}

impl HashemLoginResult {
    fn fail(code: &str, message: impl Into<String>) -> Self {
        Self {
            status: "error".into(),
            error_code: Some(code.into()),
            message: Some(message.into()),
            ..Default::default()
        }
    }
}

fn conn_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("hashem-connection.json"))
}

fn load_conn(app: &tauri::AppHandle) -> Option<HashemConnection> {
    let raw = std::fs::read_to_string(conn_file(app).ok()?).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_conn(app: &tauri::AppHandle, c: &HashemConnection) -> Result<(), String> {
    let p = conn_file(app)?;
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_string_pretty(c).map_err(|e| e.to_string())?;
    std::fs::write(p, data).map_err(|e| e.to_string())
}

fn load_session() -> Option<Session> {
    let raw = keychain::get_named_secret(SESSION_NAME).ok()??;
    serde_json::from_str(&raw).ok()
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

/// The panel's address, or an error code. Plain http is only for this machine:
/// it would show the password to everyone on the way.
pub fn parse_panel_url(raw: &str) -> Result<reqwest::Url, &'static str> {
    let mut url = reqwest::Url::parse(raw.trim()).map_err(|_| "invalid_url")?;
    let host = url.host_str().ok_or("invalid_url")?;
    match url.scheme() {
        "https" => {}
        "http" if matches!(host, "127.0.0.1" | "localhost" | "[::1]") => {}
        "http" => return Err("http_not_allowed"),
        _ => return Err("invalid_url"),
    }
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

fn ensure_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// Custom rustls verifier used ONLY during Step 1 (certificate probe) before any
/// credentials are transmitted. Captures the leaf cert DER and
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

/// Strict pinned leaf-certificate verifier used for EVERY
/// request. Rejects any certificate whose DER SHA-256 differs from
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
/// without sending any HTTP request.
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

/// No client follows redirects: one would carry the password or the session
/// somewhere else.
pub fn build_verified_http_client(
    trust_mode: &str,
    expected_fp: &str,
) -> Result<(reqwest::Client, Arc<Mutex<Option<String>>>), String> {
    ensure_crypto_provider();
    let observed_mismatch = Arc::new(Mutex::new(None));
    if trust_mode == "localhost_http" {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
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
            .redirect(reqwest::redirect::Policy::none())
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
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;
    Ok((client, observed_mismatch))
}

fn request_path_ok(p: &str) -> bool {
    let path = p.split('?').next().unwrap_or("");
    path.starts_with("/api/")
        && !path.contains("..")
        && !p.chars().any(|c| matches!(c, '#' | '\\' | ' ' | '\r' | '\n'))
}

/// Hashem's own error, "CODE: message — hint", and its code.
fn hashem_error(status: u16, body: &[u8]) -> (String, String) {
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct ApiError {
        error_code: String,
        error: String,
        hint: String,
    }
    let e: ApiError = serde_json::from_slice(body).unwrap_or_default();
    if e.error.is_empty() {
        return (String::new(), format!("HTTP {}", status));
    }
    let mut text = e.error;
    if !e.hint.is_empty() {
        text = format!("{} — {}", text, e.hint);
    }
    if !e.error_code.is_empty() {
        text = format!("{}: {}", e.error_code, text);
    }
    (e.error_code, text)
}

/// The session cookie of a sign-in answer.
fn session_cookie(headers: &reqwest::header::HeaderMap) -> Option<String> {
    headers
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .filter_map(|v| v.split(';').next())
        .find_map(|kv| kv.trim().strip_prefix("gre_session="))
        .filter(|v| !v.is_empty())
        .map(str::to_string)
}

#[tauri::command]
pub fn hashem_get_connection(app: tauri::AppHandle) -> Option<HashemConnection> {
    let mut conn = load_conn(&app)?;
    // Also a link that version 1.1 paired: it has no session.
    if conn.status == "connected" && load_session().is_none() {
        conn.status = "disconnected".into();
    }
    Some(conn)
}

#[tauri::command]
pub async fn hashem_login(
    app: tauri::AppHandle,
    panel_url: String,
    username: String,
    password: String,
    code: String,
    trust_cert_fp: Option<String>,
) -> Result<HashemLoginResult, String> {
    let url = match parse_panel_url(&panel_url) {
        Ok(u) => u,
        Err(c) => return Ok(HashemLoginResult::fail(c, "")),
    };
    let base = url.as_str().trim_end_matches('/').to_string();
    let (trust, fp) = if url.scheme() == "http" {
        ("localhost_http", String::new())
    } else {
        // Read the certificate before anything secret is sent.
        let (fp, trusted) = match probe_server_cert(&url).await {
            Ok(v) => v,
            Err(e) => return Ok(HashemLoginResult::fail("unreachable", e)),
        };
        if trusted {
            ("webpki", fp)
        } else if normalize_fingerprint(trust_cert_fp.as_deref().unwrap_or("")) == fp {
            ("pin", fp)
        } else {
            return Ok(HashemLoginResult {
                status: "confirm_cert".into(),
                cert_fingerprint: Some(fp),
                ..Default::default()
            });
        }
    };

    let (client, _) = build_verified_http_client(trust, &fp)?;
    let resp = match client
        .post(format!("{}/api/login", base))
        .timeout(READ_TIMEOUT)
        .json(&serde_json::json!({"username": username, "password": password, "code": code.trim()}))
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return Ok(HashemLoginResult::fail("unreachable", e.to_string())),
    };
    let status = resp.status().as_u16();
    let session = session_cookie(resp.headers());
    let body = resp.bytes().await.map_err(|e| e.to_string())?;
    if status != 200 {
        let (c, text) = hashem_error(status, &body);
        return Ok(HashemLoginResult::fail(if c.is_empty() { "not_hashem" } else { &c }, text));
    }
    let csrf = serde_json::from_slice::<serde_json::Value>(&body)
        .ok()
        .and_then(|v| v.get("csrf_token")?.as_str().map(str::to_string));
    let (Some(session), Some(csrf)) = (session, csrf) else {
        return Ok(HashemLoginResult::fail("not_hashem", ""));
    };

    let secret = serde_json::to_string(&Session { session, csrf }).map_err(|e| e.to_string())?;
    keychain::set_named_secret(SESSION_NAME, &secret)?;
    let _ = keychain::delete_named_secret(OLD_DEVICE_KEY);
    let conn = HashemConnection {
        status: "connected".into(),
        panel_url: base,
        username,
        cert_fingerprint: fp,
        new_cert_fingerprint: None,
        trust_mode: trust.into(),
        last_sync: now_unix(),
    };
    save_conn(&app, &conn)?;
    Ok(HashemLoginResult {
        status: "connected".into(),
        connection: Some(conn),
        ..Default::default()
    })
}

/// Pins the new certificate, which must be the one the panel showed.
#[tauri::command]
pub fn hashem_trust_new_cert(
    app: tauri::AppHandle,
    fingerprint: String,
) -> Result<HashemConnection, String> {
    let mut conn = load_conn(&app).ok_or("NOT_CONNECTED")?;
    if conn.new_cert_fingerprint.as_deref() != Some(fingerprint.as_str()) {
        return Err("this is not the certificate the panel showed".into());
    }
    conn.cert_fingerprint = fingerprint;
    conn.new_cert_fingerprint = None;
    conn.status = "connected".into();
    save_conn(&app, &conn)?;
    Ok(conn)
}

#[tauri::command]
pub async fn hashem_request(
    app: tauri::AppHandle,
    method: String,
    path: String,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let mut conn = load_conn(&app).ok_or("NOT_CONNECTED")?;
    if conn.status == "cert_changed" {
        return Err("CERT_CHANGED".into());
    }
    let session = load_session().ok_or("SESSION_ENDED")?;
    if !matches!(method.as_str(), "GET" | "POST") || !request_path_ok(&path) {
        return Err("this request is not allowed".into());
    }
    let (client, mismatch) = build_verified_http_client(&conn.trust_mode, &conn.cert_fingerprint)?;
    let url = format!("{}{}", conn.panel_url, path);
    let mut req = if method == "POST" {
        client
            .post(&url)
            .timeout(WRITE_TIMEOUT)
            .header("X-CSRF-Token", &session.csrf)
            .header("X-User-Active", "1") // only the user starts these
            .json(&body.unwrap_or_else(|| serde_json::json!({})))
    } else {
        client.get(&url).timeout(READ_TIMEOUT)
    };
    req = req.header("Cookie", format!("gre_session={}", session.session));

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            if let Some(got) = mismatch.lock().ok().and_then(|g| g.clone()) {
                conn.status = "cert_changed".into();
                conn.new_cert_fingerprint = Some(got);
                save_conn(&app, &conn)?;
                return Err("CERT_CHANGED".into());
            }
            return Err(format!("UNREACHABLE: {}", e));
        }
    };
    let status = resp.status().as_u16();
    let raw = resp.bytes().await.map_err(|e| format!("UNREACHABLE: {}", e))?;
    if !(200..300).contains(&status) {
        // /api/nv/ carries a token of its own: its 401 is not the login's end.
        if status == 401 && !path.starts_with("/api/nv/") {
            let _ = keychain::delete_named_secret(SESSION_NAME);
            return Err("SESSION_ENDED".into());
        }
        return Err(hashem_error(status, &raw).1);
    }
    let val = serde_json::from_slice(&raw)
        .map_err(|_| "the answer is not from a Hashem panel".to_string())?;
    conn.last_sync = now_unix();
    let _ = save_conn(&app, &conn);
    Ok(val)
}

#[tauri::command]
pub async fn hashem_disconnect(app: tauri::AppHandle) -> Result<(), String> {
    let _ = tokio::time::timeout(
        Duration::from_secs(10),
        hashem_request(app.clone(), "POST".into(), "/api/logout".into(), None),
    )
    .await;
    keychain::delete_named_secret(SESSION_NAME)?;
    let _ = keychain::delete_named_secret(OLD_DEVICE_KEY);
    match std::fs::remove_file(conn_file(&app)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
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
    fn plain_http_only_to_this_machine() {
        assert_eq!(parse_panel_url("http://203.0.113.9:7070/abc").unwrap_err(), "http_not_allowed");
        assert_eq!(parse_panel_url("panel.example.com").unwrap_err(), "invalid_url");
        assert!(parse_panel_url("http://127.0.0.1:17071/abc").is_ok());
        let u = parse_panel_url(" https://u:p@panel.example.com:7443/abc/?x=1#/nodes ").unwrap();
        assert_eq!(u.as_str(), "https://panel.example.com:7443/abc/");
    }

    #[test]
    fn only_api_paths_are_requested() {
        assert!(request_path_ok("/api/nodes?view=tunnels"));
        for bad in ["/login", "/api/../x", "https://a/api/x", "/api/x#y", "/api/x y"] {
            assert!(!request_path_ok(bad), "{bad}");
        }
    }

    #[test]
    fn reads_hashem_answers() {
        let (code, text) = hashem_error(403, br#"{"error_code":"E-LIC-01","error":"license needed","hint":"Add one"}"#);
        assert_eq!((code.as_str(), text.as_str()), ("E-LIC-01", "E-LIC-01: license needed — Add one"));
        assert_eq!(hashem_error(502, b"<html>").1, "HTTP 502");
        let mut h = reqwest::header::HeaderMap::new();
        h.append("set-cookie", "gre_csrf=c; Path=/".parse().unwrap());
        h.append("set-cookie", "gre_session=abc.def=; Path=/x/; HttpOnly".parse().unwrap());
        assert_eq!(session_cookie(&h).as_deref(), Some("abc.def="));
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
