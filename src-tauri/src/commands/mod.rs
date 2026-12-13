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
    state.scan_cancel.store(false, Ordering::SeqCst);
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
