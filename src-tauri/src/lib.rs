pub mod asn;
pub mod commands;
pub mod db;
pub mod keychain;
pub mod models;
pub mod parser;
pub mod scanner;
pub mod scheduler;
pub mod ssh;

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running SNI Hunter");
}
