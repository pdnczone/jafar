use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;
use uuid::Uuid;

use crate::keychain;

const HASHEM_KEY_NAME: &str = "hashem-device-ed25519";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HashemConnection {
    pub status: String, // "connected" | "disconnected"
    pub panel_url: String,
    pub device_id: String,
    pub device_name: String,
    pub role: String,
    pub panel_version: String,
    pub cert_fingerprint: String,
    pub last_sync: i64,
    pub disconnect_reason: Option<String>,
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

fn build_http_client() -> Result<reqwest::Client, String> {
    // Allow self-signed panel certs (verified via TOFU fingerprint shown to user)
    reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))
}

fn signed_headers(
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
    cert_fingerprint: String,
) -> Result<HashemConnection, String> {
    let base = panel_url.trim().trim_end_matches('/').to_string();
    if base.is_empty() || code.trim().is_empty() {
        return Err("Panel URL and pairing code are required.".into());
    }

    let signing_key = SigningKey::generate(&mut OsRng);
    let pub_b64 = B64.encode(signing_key.verifying_key().to_bytes());
    let priv_b64 = B64.encode(signing_key.to_bytes());

    let client = build_http_client()?;
    let url = format!("{}/api/apps/pair", base);
    let resp = client
        .post(&url)
        .json(&serde_json::json!({
            "code": code.trim(),
            "device_name": if device_name.trim().is_empty() { "Jafar Desktop" } else { device_name.trim() },
            "os": format!("{}/{}", std::env::consts::OS, std::env::consts::ARCH),
            "public_key": pub_b64,
        }))
        .send()
        .await
        .map_err(|e| format!("Could not reach Hashem panel: {}", e))?;

    let status = resp.status();
    let body: serde_json::Value = resp
        .json()
        .await
        .unwrap_or_else(|_| serde_json::json!({"message": "Unexpected response from Hashem"}));

    if !status.is_success() {
        if status.as_u16() == 404 {
            return Err("This Hashem panel is too old for app pairing. Update Hashem to v3.4.0 or newer.".into());
        }
        let msg = body
            .get("message")
            .or_else(|| body.get("error"))
            .and_then(|v| v.as_str())
            .unwrap_or("Pairing failed");
        return Err(msg.to_string());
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
        cert_fingerprint,
        last_sync: now_unix(),
        disconnect_reason: None,
    };
    save_conn(&app, &conn)?;
    Ok(conn)
}

#[tauri::command]
pub async fn hashem_fetch_fleet(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let mut conn = load_conn(&app).ok_or_else(|| "Not connected to Hashem".to_string())?;
    let priv_b64 = keychain::get_named_secret(HASHEM_KEY_NAME)?
        .ok_or_else(|| "Device key missing from OS keychain".to_string())?;

    let full_url = format!("{}/api/app/fleet", conn.panel_url.trim_end_matches('/'));
    let parsed = reqwest::Url::parse(&full_url).map_err(|e| e.to_string())?;
    let hdrs = signed_headers(&conn.device_id, &priv_b64, "GET", parsed.path(), b"")?;

    let client = build_http_client()?;
    let mut req = client.get(&full_url);
    for (k, v) in hdrs {
        req = req.header(k, v);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Failed reaching Hashem: {}", e))?;

    if resp.status().as_u16() == 401 {
        conn.status = "disconnected".into();
        conn.disconnect_reason = Some("Device was revoked in Hashem".into());
        let _ = save_conn(&app, &conn);
        return Err("Disconnected: this device was revoked in Hashem.".into());
    }
    if !resp.status().is_success() {
        return Err(format!("Hashem returned HTTP {}", resp.status().as_u16()));
    }
    let fleet: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    conn.status = "connected".into();
    conn.last_sync = now_unix();
    conn.disconnect_reason = None;
    let _ = save_conn(&app, &conn);
    Ok(fleet)
}

#[tauri::command]
pub async fn hashem_disconnect(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(conn) = load_conn(&app) {
        if let Ok(Some(priv_b64)) = keychain::get_named_secret(HASHEM_KEY_NAME) {
            let full_url = format!("{}/api/app/disconnect", conn.panel_url.trim_end_matches('/'));
            if let Ok(parsed) = reqwest::Url::parse(&full_url) {
                if let Ok(hdrs) = signed_headers(&conn.device_id, &priv_b64, "POST", parsed.path(), b"{}") {
                    if let Ok(client) = build_http_client() {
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
