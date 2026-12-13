pub mod asn;
pub mod commands;
pub mod db;
pub mod hashem;
pub mod keychain;
pub mod models;
pub mod parser;
pub mod scanner;
pub mod scheduler;
pub mod ssh;

use std::backtrace::Backtrace;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use chrono::Utc;
use tauri::Manager;

use crate::asn::AsnDb;
use crate::commands::AppState;
use crate::db::Database;

fn resolve_db_path(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(app_data) = app.path().app_data_dir() {
        return app_data.join("sni-hunter.db");
    }
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("sni-hunter")
        .join("sni-hunter.db")
}

pub fn resolve_log_dir(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(dir) = app.path().app_log_dir() {
        return dir;
    }
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("jafar")
        .join("logs")
}

fn install_panic_hook(log_dir: PathBuf) {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let _ = std::fs::create_dir_all(&log_dir);
        let ts = Utc::now().to_rfc3339();
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".into());
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(|s| s.as_str()))
            .unwrap_or("unknown panic payload");
        let bt = Backtrace::force_capture();
        let report = format!(
            "Jafar Crash Report\nTime: {}\nOS/Arch: {}/{}\nLocation: {}\nMessage: {}\n\nBacktrace:\n{}\n",
            ts,
            std::env::consts::OS,
            std::env::consts::ARCH,
            location,
            payload,
            bt
        );
        let _ = std::fs::write(log_dir.join("last-crash.log"), &report);
        if let Ok(mut f) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_dir.join("crash.log"))
        {
            let _ = writeln!(f, "==== {} ====\n{}", ts, report);
        }
        prev(info);
    }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let log_dir = resolve_log_dir(app.handle());
            install_panic_hook(log_dir);

            let db_path = resolve_db_path(app.handle());
            let db = Arc::new(Mutex::new(
                Database::open(&db_path).expect("Failed to initialize SQLite database"),
            ));

            let asn_db = match scanner::resolve_asn_db_path(app.handle()) {
                Some(path) => Arc::new(AsnDb::load_from_gzip(&path).unwrap_or_else(|_| AsnDb::empty())),
                None => Arc::new(AsnDb::empty()),
            };

            let scan_cancel = Arc::new(AtomicBool::new(false));
            scheduler::spawn_scheduler(
                app.handle().clone(),
                db.clone(),
                asn_db.clone(),
                scan_cancel.clone(),
            );

            app.manage(AppState {
                db,
                asn_db,
                scan_cancel,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_servers,
            commands::save_server,
            commands::delete_server,
            commands::test_server_ssh,
            commands::reset_server_tofu,
            commands::list_snis,
            commands::add_sni,
            commands::bulk_import_snis,
            commands::update_sni_tags,
            commands::set_sni_flags,
            commands::delete_sni,
            commands::get_settings,
            commands::save_settings,
            commands::get_dashboard_summary,
            commands::list_scans,
            commands::get_scan_results,
            commands::get_domain_history,
            commands::start_scan,
            commands::cancel_scan,
            commands::start_discover,
            commands::get_asn_db_status,
            commands::get_last_crash_report,
            commands::clear_last_crash_report,
            commands::verify_and_save_server,
            commands::inspect_ssh_key,
            commands::list_local_ssh_keys,
            commands::update_sni_database,
            hashem::hashem_get_connection,
            hashem::hashem_pair,
            hashem::hashem_trust_new_cert,
            hashem::hashem_signed_request,
            hashem::hashem_fetch_fleet,
            hashem::hashem_disconnect,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Jafar");
}
