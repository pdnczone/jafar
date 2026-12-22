use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, State};

use crate::asn::AsnDb;
use crate::db::Database;
use crate::models::{
    AppSettings, DashboardSummary, DiscoverStartInput, DomainStabilityPoint, ScanResult, ScanRun,
    ScanStartInput, Server, ServerInput, SniInput, SniRecord,
};
use crate::scanner;
use crate::ssh::{self, SshTestResponse};

pub struct AppState {
    pub db: Arc<Mutex<Database>>,
    pub asn_db: Arc<AsnDb>,
    pub scan_cancel: Arc<AtomicBool>,
}

#[tauri::command]
pub fn list_servers(state: State<'_, AppState>) -> Result<Vec<Server>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_servers()
}

#[tauri::command]
pub fn save_server(state: State<'_, AppState>, input: ServerInput) -> Result<Server, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.save_server(input)
}

#[tauri::command]
pub fn delete_server(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_server(&id)
}

#[tauri::command]
pub async fn test_server_ssh(
    state: State<'_, AppState>,
    server_id: String,
    trust_new_host: bool,
) -> Result<SshTestResponse, String> {
    let server = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.list_servers()?
            .into_iter()
            .find(|s| s.id == server_id)
            .ok_or_else(|| "Server not found".to_string())?
    };

    let (resp, new_tofu) = ssh::test_server_ssh(&server, trust_new_host).await;

    if resp.status == "ok" {
        let asn_info = state.asn_db.lookup_ipv4(&server.host);
        if let Ok(db) = state.db.lock() {
            let _ = db.update_server_connection_meta(
                &server.id,
                new_tofu.as_ref().map(|(f, _)| f.as_str()),
                new_tofu.as_ref().map(|(_, a)| a.as_str()),
                asn_info.as_ref().map(|a| a.asn),
                asn_info.as_ref().map(|a| a.org.as_str()),
                asn_info.as_ref().map(|a| a.country.as_str()),
            );
        }
    }

    Ok(resp)
}

#[tauri::command]
pub fn reset_server_tofu(state: State<'_, AppState>, server_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.reset_server_tofu(&server_id)
}

#[tauri::command]
pub fn list_snis(state: State<'_, AppState>) -> Result<Vec<SniRecord>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_snis()
}

#[tauri::command]
pub fn add_sni(state: State<'_, AppState>, input: SniInput) -> Result<SniRecord, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.add_sni(input)
}

#[tauri::command]
pub fn bulk_import_snis(state: State<'_, AppState>, items: Vec<SniInput>) -> Result<usize, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.bulk_import_snis(items)
}

#[tauri::command]
pub fn update_sni_tags(
    state: State<'_, AppState>,
    id: String,
    tags: Vec<String>,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.update_sni_tags(&id, &tags)
}

#[tauri::command]
pub fn set_sni_flags(
    state: State<'_, AppState>,
    id: String,
    is_favorite: Option<bool>,
    is_blacklisted: Option<bool>,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.set_sni_flags(&id, is_favorite, is_blacklisted)
}

#[tauri::command]
pub fn delete_sni(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_sni(&id)
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.get_settings()
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.save_settings(&settings)
}

#[tauri::command]
pub fn get_dashboard_summary(state: State<'_, AppState>) -> Result<DashboardSummary, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.get_dashboard_summary()
}

#[tauri::command]
pub fn list_scans(state: State<'_, AppState>) -> Result<Vec<ScanRun>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_scans()
}

#[tauri::command]
pub fn get_scan_results(
    state: State<'_, AppState>,
    scan_id: String,
) -> Result<Vec<ScanResult>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.get_scan_results(&scan_id)
}

#[tauri::command]
pub fn get_domain_history(
    state: State<'_, AppState>,
    domain: String,
) -> Result<Vec<DomainStabilityPoint>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.get_domain_history(&domain)
}

#[tauri::command]
pub async fn start_scan(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ScanStartInput,
) -> Result<String, String> {
    scanner::run_full_scan(
        app,
        state.db.clone(),
        state.asn_db.clone(),
        state.scan_cancel.clone(),
        input,
    )
    .await
}

#[tauri::command]
pub fn cancel_scan(state: State<'_, AppState>) -> Result<(), String> {
    state.scan_cancel.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn start_discover(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DiscoverStartInput,
) -> Result<(), String> {
    scanner::run_foreign_discover(app, state.db.clone(), input).await
}

#[tauri::command]
pub fn get_asn_db_status(state: State<'_, AppState>) -> usize {
    state.asn_db.len()
}

#[tauri::command]
pub fn get_last_crash_report(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let p = crate::resolve_log_dir(&app).join("last-crash.log");
    if !p.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(&p).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_last_crash_report(app: tauri::AppHandle) -> Result<(), String> {
    let p = crate::resolve_log_dir(&app).join("last-crash.log");
    if p.exists() {
        let _ = std::fs::remove_file(p);
    }
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyAndSaveResponse {
    pub test: SshTestResponse,
    pub server: Option<Server>,
}

/// Real SSH verification BEFORE writing anything to SQLite or OS Keychain.
/// If authentication fails or the user cancels TOFU, nothing is persisted.
#[tauri::command]
pub async fn verify_and_save_server(
    state: State<'_, AppState>,
    input: ServerInput,
    trust_new_host: bool,
    trust_changed_key: bool,
) -> Result<VerifyAndSaveResponse, String> {
    // Load existing server if editing so we preserve existing TOFU fingerprint and stored secret if omitted.
    let existing = if let Some(ref id) = input.id {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.list_servers()?.into_iter().find(|s| &s.id == id)
    } else {
        None
    };

    let expected_fp = if trust_changed_key {
        None
    } else {
        existing.as_ref().and_then(|s| s.host_key_fingerprint.clone())
    };
    let expected_alg = if trust_changed_key {
        None
    } else {
        existing.as_ref().and_then(|s| s.host_key_algorithm.clone())
    };

    let candidate = Server {
        id: input.id.clone().unwrap_or_else(|| "pending".into()),
        name: input.name.clone(),
        role: input.role.clone(),
        host: input.host.clone(),
        port: input.port,
        username: input.username.clone(),
        auth_type: input.auth_type.clone(),
        key_path: input.key_path.clone(),
        has_secret: input.secret.as_deref().map(|s| !s.is_empty()).unwrap_or(false),
        host_key_fingerprint: expected_fp,
        host_key_algorithm: expected_alg,
        reality_mode: input
            .reality_mode
            .clone()
            .unwrap_or_else(|| "temp_responder".into()),
        reality_port: input.reality_port.unwrap_or(443),
        asn: None,
        org: None,
        country: None,
        last_connected_at: None,
        created_at: String::new(),
        updated_at: String::new(),
    };

    let secret_override = match input.secret.as_deref().filter(|s| !s.is_empty()) {
        Some(s) => Some(s.to_string()),
        None => existing
            .as_ref()
            .and_then(|s| crate::keychain::get_server_secret(&s.id).ok().flatten()),
    };
    let inline_key_override = match input.inline_key.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(k) => Some(k.to_string()),
        None => existing
            .as_ref()
            .and_then(|s| crate::keychain::get_inline_key(&s.id).ok().flatten()),
    };

    let (resp, new_tofu) = ssh::test_server_ssh_with_creds(
        &candidate,
        trust_new_host || trust_changed_key,
        secret_override,
        inline_key_override.clone(),
    )
    .await;

    if resp.status != "ok" {
        return Ok(VerifyAndSaveResponse {
            test: resp,
            server: None,
        });
    }

    // Auth succeeded! Now persist server, inline key (keychain only), TOFU pin & ASN metadata.
    let saved = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let srv = db.save_server(input.clone())?;
        if let Some(ref pem) = input.inline_key.as_deref().filter(|s| !s.trim().is_empty()) {
            crate::keychain::set_inline_key(&srv.id, pem)?;
        }
        let asn_info = state.asn_db.lookup_ipv4(&srv.host);
        let fp = new_tofu
            .as_ref()
            .map(|(f, _)| f.as_str())
            .or(resp.fingerprint.as_deref());
        let alg = new_tofu
            .as_ref()
            .map(|(_, a)| a.as_str())
            .or(resp.algorithm.as_deref());
        let _ = db.update_server_connection_meta(
            &srv.id,
            fp,
            alg,
            asn_info.as_ref().map(|a| a.asn),
            asn_info.as_ref().map(|a| a.org.as_str()),
            asn_info.as_ref().map(|a| a.country.as_str()),
        );
        db.list_servers()?
            .into_iter()
            .find(|s| s.id == srv.id)
            .unwrap_or(srv)
    };

    Ok(VerifyAndSaveResponse {
        test: resp,
        server: Some(saved),
    })
}

#[tauri::command]
pub fn inspect_ssh_key(path_or_pem: String, is_inline: bool) -> ssh::SshKeyInspection {
    ssh::inspect_ssh_key(&path_or_pem, is_inline)
}

#[tauri::command]
pub fn list_local_ssh_keys() -> Vec<String> {
    ssh::list_local_ssh_keys()
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SniDbUpdateResult {
    pub source: String,
    pub added: usize,
    pub sha256: String,
}

#[tauri::command]
pub async fn update_sni_database(
    state: State<'_, AppState>,
) -> Result<SniDbUpdateResult, String> {
    use sha2::{Digest, Sha256};

    let sources = [
        (
            "github",
            "https://github.com/pdnczone/jafar/releases/latest/download/sni-db.json",
            "https://github.com/pdnczone/jafar/releases/latest/download/sni-db.sha256",
        ),
        (
            "pdnczone-mirror",
            "https://pdnczone.com/dl/github.com/pdnczone/jafar/releases/latest/download/sni-db.json",
            "https://pdnczone.com/dl/github.com/pdnczone/jafar/releases/latest/download/sni-db.sha256",
        ),
    ];

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let mut last_err = String::new();
    for (name, db_url, hash_url) in sources {
        let hash_res = match client.get(hash_url).send().await {
            Ok(r) if r.status().is_success() => r.text().await.unwrap_or_default(),
            Ok(r) => {
                last_err = format!("{} hash HTTP {}", name, r.status());
                continue;
            }
            Err(e) => {
                last_err = format!("{} hash error: {}", name, e);
                continue;
            }
        };
        let expected_hash = hash_res
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim()
            .to_lowercase();
        if expected_hash.len() != 64 {
            last_err = format!("{} returned invalid sha256 manifest", name);
            continue;
        }
        let body = match client.get(db_url).send().await {
            Ok(r) if r.status().is_success() => r.text().await.unwrap_or_default(),
            Ok(r) => {
                last_err = format!("{} db HTTP {}", name, r.status());
                continue;
            }
            Err(e) => {
                last_err = format!("{} db error: {}", name, e);
                continue;
            }
        };
        let actual_hash = hex::encode(Sha256::digest(body.as_bytes()));
        if actual_hash != expected_hash {
            last_err = format!("{} SHA-256 mismatch (refused)", name);
            continue;
        }
        let added = {
            let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
            db.upsert_sni_db_json(&body)?
        };
        return Ok(SniDbUpdateResult {
            source: name.to_string(),
            added,
            sha256: actual_hash,
        });
    }
    Err(format!("SNI list update failed: {}", last_err))
}
