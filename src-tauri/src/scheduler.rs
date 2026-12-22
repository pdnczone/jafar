use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::asn::AsnDb;
use crate::db::Database;
use crate::models::ScanStartInput;
use crate::scanner;

/// In-app background scheduler: checks settings every 60s while the app is open
/// and triggers a scheduled re-scan whenever `schedule_interval_hours` (> 0) elapses.
pub fn spawn_scheduler(
    app: AppHandle,
    db: Arc<Mutex<Database>>,
    asn_db: Arc<AsnDb>,
    cancel_flag: Arc<AtomicBool>,
) {
    tauri::async_runtime::spawn(async move {
        let mut last_run = Instant::now();
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;

            let settings = match db.lock() {
                Ok(g) => match g.get_settings() {
                    Ok(s) => s,
                    Err(_) => continue,
                },
                Err(_) => continue,
            };

            if settings.schedule_interval_hours == 0 {
                continue;
            }

            let interval = Duration::from_secs(settings.schedule_interval_hours as u64 * 3600);
            if last_run.elapsed() >= interval {
                last_run = Instant::now();
                let _ = scanner::run_full_scan(
                    app.clone(),
                    db.clone(),
                    asn_db.clone(),
                    cancel_flag.clone(),
                    ScanStartInput {
                        target_mode: "all".into(),
                        category: None,
                        domains: None,
                        workers: Some(settings.workers),
                        timeout_sec: Some(settings.timeout_sec),
                        reality_attempts: Some(settings.reality_attempts),
                        include_local: settings.include_local_mode,
                        iran_server_id: None,
                        foreign_server_id: None,
                    },
                )
                .await;
            }
        }
    });
}
