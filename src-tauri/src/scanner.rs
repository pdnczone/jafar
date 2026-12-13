use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use chrono::Utc;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use uuid::Uuid;

use crate::asn::AsnDb;
use crate::db::Database;
use crate::models::{DiscoverStartInput, ScanResult, ScanStartInput};
use crate::parser::{parse_probe_line, DiscoverProbeResult, SniProbeResult};
use crate::ssh;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiScanEvent {
    pub scan_id: String,
    pub event_type: String, // "status" | "progress" | "result" | "error" | "done"
    pub vantage: Option<String>,
    pub domain: Option<String>,
    pub stage: Option<String>,
    pub completed: Option<i64>,
    pub total: Option<i64>,
    pub message: Option<String>,
    pub result: Option<ScanResult>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiDiscoverEvent {
    pub event_type: String, // "progress" | "discover" | "error" | "done"
    pub completed: Option<i64>,
    pub total: Option<i64>,
    pub message: Option<String>,
    pub result: Option<DiscoverProbeResult>,
}

pub fn resolve_probes_dir(app: &AppHandle) -> PathBuf {
    use tauri::Manager;
    if let Ok(res_dir) = app.path().resource_dir() {
        let p = res_dir.join("resources").join("probes");
        if p.exists() {
            return p;
        }
        let p2 = res_dir.join("probes");
        if p2.exists() {
            return p2;
        }
    }
    PathBuf::from("resources").join("probes")
}

pub fn resolve_asn_db_path(app: &AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    if let Ok(res_dir) = app.path().resource_dir() {
        let p = res_dir
            .join("resources")
            .join("asn")
            .join("ip2asn-v4-u32.tsv.gz");
        if p.exists() {
            return Some(p);
        }
    }
    let dev = PathBuf::from("resources")
        .join("asn")
        .join("ip2asn-v4-u32.tsv.gz");
    if dev.exists() {
        return Some(dev);
    }
    None
}

fn process_probe_result(
    scan_id: &str,
    probe: SniProbeResult,
    raw_line: &str,
    sni_map: &HashMap<String, String>,
    db: &Arc<Mutex<Database>>,
    asn_db: &Arc<AsnDb>,
) -> ScanResult {
    let primary_ip = probe.resolved_ips.first().cloned();
    let asn_info = primary_ip
        .as_deref()
        .and_then(|ip| asn_db.lookup_ipv4(ip));

    // Scoring is computed in the shared Go core (probe/internal/scoring);
    // Tauri enriches with offline ASN metadata and persists/displays the scored result.
    let result = ScanResult {
        id: Uuid::new_v4().to_string(),
        scan_id: scan_id.to_string(),
        sni_id: sni_map.get(&probe.domain).cloned(),
        domain: probe.domain,
        vantage: probe.vantage,
        eligible: probe.eligible,
        disqualify_reason: probe.disqualify_reason,
        score: probe.score,
        recommendation_reason: probe.recommendation_reason,
        resolved_ips: probe.resolved_ips,
        asn: asn_info.as_ref().map(|a| a.asn),
        asn_org: asn_info.as_ref().map(|a| a.org.clone()),
        country: asn_info.as_ref().map(|a| a.country.clone()),
        is_cdn: asn_info.as_ref().map(|a| a.is_cdn).unwrap_or(false),
        tcp_min_ms: probe.tcp_min_ms,
        tcp_avg_ms: probe.tcp_avg_ms,
        tcp_jitter_ms: probe.tcp_jitter_ms,
        tls_version: probe.tls_version,
        tls_key_exchange: probe.tls_key_exchange,
        tls_alpn: probe.tls_alpn,
        cert_valid: probe.cert_valid,
        cert_san_match: probe.cert_san_match,
        cert_issuer: probe.cert_issuer,
        cert_expiry: probe.cert_expiry,
        ocsp_stapling: probe.ocsp_stapling,
        http_status: probe.http_status,
        http_redirect_cross_domain: probe.http_redirect_cross_domain,
        dpi_status: probe.dpi_status,
        reality_success_rate: probe.reality_success_rate,
        reality_avg_ms: probe.reality_avg_ms,
        reality_throughput_kbps: probe.reality_throughput_kbps,
        created_at: Utc::now().to_rfc3339(),
    };

    if let Ok(g) = db.lock() {
        let _ = g.insert_scan_result(&result, raw_line);
    }
    result
}

pub async fn run_full_scan(
    app: AppHandle,
    db: Arc<Mutex<Database>>,
    asn_db: Arc<AsnDb>,
    cancel_flag: Arc<AtomicBool>,
    input: ScanStartInput,
) -> Result<String, String> {
    let (settings, servers, snis) = {
        let g = db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (g.get_settings()?, g.list_servers()?, g.list_snis()?)
    };

    let iran_server = servers.iter().find(|s| s.role == "iran").cloned();
    let foreign_server = servers.iter().find(|s| s.role == "foreign").cloned();

    if iran_server.is_none() && !input.include_local {
        return Err(
            "Configure an Iran VPS in Servers or enable Local PC mode to run a scan.".to_string(),
        );
    }

    let targets: Vec<_> = snis
        .into_iter()
        .filter(|s| !s.is_blacklisted)
        .filter(|s| match input.target_mode.as_str() {
            "favorites" => s.is_favorite,
            "category" => input
                .category
                .as_deref()
                .map(|c| c == "all" || s.category == c)
                .unwrap_or(true),
            "selected" => input
                .domains
                .as_ref()
                .map(|list| list.iter().any(|d| d.eq_ignore_ascii_case(&s.domain)))
                .unwrap_or(false),
            _ => true,
        })
        .collect();

    if targets.is_empty() {
        return Err("No eligible SNI targets selected for scan.".to_string());
    }

    let locally_blocked = {
        let g = db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        g.list_locally_blocked_domains().unwrap_or_default()
    };
    // Push domains previously observed as SNI-blocked from Iran to the end of quick passes
    // (never deleted, since blocks can change).
    let mut domains: Vec<String> = targets.iter().map(|s| s.domain.clone()).collect();
    if !locally_blocked.is_empty() {
        domains.sort_by_key(|d| if locally_blocked.contains(d) { 1u8 } else { 0u8 });
    }
    let sni_map: HashMap<String, String> = targets
        .into_iter()
        .map(|s| (s.domain, s.id))
        .collect();

    let total_targets = domains.len() as i64;
    let config_json = serde_json::to_string(&input).unwrap_or_else(|_| "{}".into());

    let scan_id = {
        let g = db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        g.create_scan(
            iran_server.as_ref().map(|s| s.id.as_str()),
            foreign_server.as_ref().map(|s| s.id.as_str()),
            input.include_local,
            total_targets,
            &config_json,
        )?
    };

    let probes_dir = resolve_probes_dir(&app);
    let workers = input.workers.unwrap_or(settings.workers);
    let timeout_sec = input.timeout_sec.unwrap_or(settings.timeout_sec);
    let reality_attempts = input.reality_attempts.unwrap_or(settings.reality_attempts);
    let scan_id_ret = scan_id.clone();

    tauri::async_runtime::spawn(async move {
        let emit_ev = |ev: UiScanEvent| {
            let _ = app.emit("scan:event", ev);
        };

        // 1. Start optional Foreign temporary responder if configured
        let mut responder_guard = None;
        let mut active_foreign_port = foreign_server.as_ref().map(|f| f.reality_port);

        if let Some(ref f_srv) = foreign_server {
            if f_srv.reality_mode == "temp_responder" {
                emit_ev(UiScanEvent {
                    scan_id: scan_id.clone(),
                    event_type: "status".into(),
                    vantage: Some("foreign_vps".into()),
                    domain: None,
                    stage: Some("responder".into()),
                    completed: None,
                    total: Some(total_targets),
                    message: Some(format!(
                        "Starting temporary TLS 1.3 responder on {} :{}...",
                        f_srv.host, f_srv.reality_port
                    )),
                    result: None,
                });
                match ssh::start_foreign_responder(f_srv, &probes_dir, settings.keep_remote_agent)
                    .await
                {
                    Ok(handle) => {
                        active_foreign_port = Some(handle.port);
                        responder_guard = Some(handle);
                    }
                    Err(e) => {
                        emit_ev(UiScanEvent {
                            scan_id: scan_id.clone(),
                            event_type: "error".into(),
                            vantage: Some("foreign_vps".into()),
                            domain: None,
                            stage: Some("responder".into()),
                            completed: None,
                            total: Some(total_targets),
                            message: Some(format!("Foreign responder error: {}", e)),
                            result: None,
                        });
                    }
                }
            }
        }

        let mut scan_failed: Option<String> = None;

        // 2. Run remote Iran VPS scan
        if let Some(ref ir_srv) = iran_server {
            if !cancel_flag.load(Ordering::SeqCst) {
                emit_ev(UiScanEvent {
                    scan_id: scan_id.clone(),
                    event_type: "status".into(),
                    vantage: Some("iran_vps".into()),
                    domain: None,
                    stage: Some("deploying".into()),
                    completed: Some(0),
                    total: Some(total_targets),
                    message: Some(format!(
                        "Connecting to Iran VPS ({}) & verifying sni-probe checksum...",
                        ir_srv.host
                    )),
                    result: None,
                });

                match ssh::connect_ssh(ir_srv, false).await {
                    Ok((session, _)) => {
                        match ssh::ensure_remote_probe(&session, &probes_dir).await {
                            Ok(remote_bin) => {
                                let mut hist_map = HashMap::new();
                                if let Ok(g) = db.lock() {
                                    for d in &domains {
                                        if let Some(st) = g.get_domain_historical_stability(d) {
                                            hist_map.insert(d.clone(), st);
                                        }
                                    }
                                }
                                let use_two_pass = domains.len() > 60 && foreign_server.is_some();
                                if foreign_server.is_none() {
                                    emit_ev(UiScanEvent {
                                        scan_id: scan_id.clone(),
                                        event_type: "status".into(),
                                        vantage: Some("iran_vps".into()),
                                        domain: None,
                                        stage: Some("dns_tls_only".into()),
                                        completed: Some(0),
                                        total: Some(total_targets),
                                        message: Some("Running DNS/TLS/cert/HTTP/ASN checks (add a foreign server for full REALITY path testing)".into()),
                                        result: None,
                                    });
                                } else if use_two_pass {
                                    emit_ev(UiScanEvent {
                                        scan_id: scan_id.clone(),
                                        event_type: "status".into(),
                                        vantage: Some("iran_vps".into()),
                                        domain: None,
                                        stage: Some("pass1_quick".into()),
                                        completed: Some(0),
                                        total: Some(total_targets),
                                        message: Some(format!(
                                            "Pass 1/2: Quick DNS + TLS screening on {} domains...",
                                            domains.len()
                                        )),
                                        result: None,
                                    });
                                }

                                let pass1_results: Arc<Mutex<Vec<(String, f64, bool)>>> =
                                    Arc::new(Mutex::new(Vec::new()));
                                let pass1_results_cb = pass1_results.clone();

                                let job = serde_json::json!({
                                    "domains": domains,
                                    "vantage": "iran_vps",
                                    "workers": workers,
                                    "timeoutSec": timeout_sec,
                                    "tcpAttempts": if use_two_pass { 1 } else { 3 },
                                    "dohUrl": settings.doh_url,
                                    "foreignHost": if use_two_pass {
                                        String::new()
                                    } else {
                                        foreign_server.as_ref().map(|f| f.host.clone()).unwrap_or_default()
                                    },
                                    "foreignPort": active_foreign_port.unwrap_or(443),
                                    "foreignAsn": foreign_server.as_ref().and_then(|f| f.asn),
                                    "foreignCountry": foreign_server.as_ref().and_then(|f| f.country.clone()).unwrap_or_default(),
                                    "realityMode": foreign_server.as_ref().map(|f| f.reality_mode.clone()).unwrap_or_else(|| "existing_xray".into()),
                                    "realityAttempts": if use_two_pass { 0 } else { reality_attempts },
                                    "payloadBytes": 512 * 1024,
                                    "weights": settings.weights,
                                    "historicalStability": hist_map
                                });
                                let job_str = job.to_string();

                                let stream_res = ssh::run_remote_probe_stream(
                                    &session,
                                    &remote_bin,
                                    "scan",
                                    &job_str,
                                    |line| {
                                        if cancel_flag.load(Ordering::SeqCst) {
                                            return;
                                        }
                                        if let Ok(ev) = parse_probe_line(&line) {
                                            match ev.event_type.as_str() {
                                                "progress" => emit_ev(UiScanEvent {
                                                    scan_id: scan_id.clone(),
                                                    event_type: "progress".into(),
                                                    vantage: Some("iran_vps".into()),
                                                    domain: ev.domain,
                                                    stage: ev.stage,
                                                    completed: ev.completed,
                                                    total: ev.total,
                                                    message: None,
                                                    result: None,
                                                }),
                                                "result" => {
                                                    if let Some(p) = ev.result {
                                                        if let Ok(mut list) = pass1_results_cb.lock() {
                                                            list.push((p.domain.clone(), p.score, p.eligible));
                                                        }
                                                        let saved = process_probe_result(
                                                            &scan_id,
                                                            p,
                                                            &line,
                                                            &sni_map,
                                                            &db,
                                                            &asn_db,
                                                        );
                                                        if let (Ok(g), Some(c)) =
                                                            (db.lock(), ev.completed)
                                                        {
                                                            let _ = g.update_scan_progress(
                                                                &scan_id, c,
                                                            );
                                                        }
                                                        emit_ev(UiScanEvent {
                                                            scan_id: scan_id.clone(),
                                                            event_type: "result".into(),
                                                            vantage: Some("iran_vps".into()),
                                                            domain: Some(saved.domain.clone()),
                                                            stage: None,
                                                            completed: ev.completed,
                                                            total: ev.total,
                                                            message: None,
                                                            result: Some(saved),
                                                        });
                                                    }
                                                }
                                                "error" => emit_ev(UiScanEvent {
                                                    scan_id: scan_id.clone(),
                                                    event_type: "error".into(),
                                                    vantage: Some("iran_vps".into()),
                                                    domain: ev.domain,
                                                    stage: None,
                                                    completed: ev.completed,
                                                    total: ev.total,
                                                    message: ev.message,
                                                    result: None,
                                                }),
                                                _ => {}
                                            }
                                        }
                                    },
                                )
                                .await;

                                // Pass 2: full REALITY path test on top 50 eligible domains
                                if stream_res.is_ok() && use_two_pass && !cancel_flag.load(Ordering::SeqCst) {
                                    let top_domains: Vec<String> = {
                                        let mut list = pass1_results.lock().map(|g| g.clone()).unwrap_or_default();
                                        list.sort_by(|a, b| {
                                            b.2.cmp(&a.2)
                                                .then_with(|| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal))
                                        });
                                        list.into_iter().filter(|x| x.2).take(50).map(|x| x.0).collect()
                                    };
                                    if !top_domains.is_empty() {
                                        emit_ev(UiScanEvent {
                                            scan_id: scan_id.clone(),
                                            event_type: "status".into(),
                                            vantage: Some("iran_vps".into()),
                                            domain: None,
                                            stage: Some("pass2_reality".into()),
                                            completed: Some(0),
                                            total: Some(top_domains.len() as i64),
                                            message: Some(format!(
                                                "Pass 2/2: Full REALITY path test on top {} candidates...",
                                                top_domains.len()
                                            )),
                                            result: None,
                                        });
                                        let job2 = serde_json::json!({
                                            "domains": top_domains,
                                            "vantage": "iran_vps",
                                            "workers": workers.min(8),
                                            "timeoutSec": timeout_sec,
                                            "tcpAttempts": 3,
                                            "dohUrl": settings.doh_url,
                                            "foreignHost": foreign_server.as_ref().map(|f| f.host.clone()).unwrap_or_default(),
                                            "foreignPort": active_foreign_port.unwrap_or(443),
                                            "foreignAsn": foreign_server.as_ref().and_then(|f| f.asn),
                                            "foreignCountry": foreign_server.as_ref().and_then(|f| f.country.clone()).unwrap_or_default(),
                                            "realityMode": foreign_server.as_ref().map(|f| f.reality_mode.clone()).unwrap_or_else(|| "existing_xray".into()),
                                            "realityAttempts": reality_attempts,
                                            "payloadBytes": 512 * 1024,
                                            "weights": settings.weights,
                                            "historicalStability": hist_map
                                        });
                                        let _ = ssh::run_remote_probe_stream(
                                            &session,
                                            &remote_bin,
                                            "scan",
                                            &job2.to_string(),
                                            |line| {
                                                if cancel_flag.load(Ordering::SeqCst) {
                                                    return;
                                                }
                                                if let Ok(ev) = parse_probe_line(&line) {
                                                    if ev.event_type == "result" {
                                                        if let Some(p) = ev.result {
                                                            let saved = process_probe_result(
                                                                &scan_id,
                                                                p,
                                                                &line,
                                                                &sni_map,
                                                                &db,
                                                                &asn_db,
                                                            );
                                                            emit_ev(UiScanEvent {
                                                                scan_id: scan_id.clone(),
                                                                event_type: "result".into(),
                                                                vantage: Some("iran_vps".into()),
                                                                domain: Some(saved.domain.clone()),
                                                                stage: Some("pass2_reality".into()),
                                                                completed: ev.completed,
                                                                total: ev.total,
                                                                message: None,
                                                                result: Some(saved),
                                                            });
                                                        }
                                                    }
                                                }
                                            },
                                        )
                                        .await;
                                    }
                                }

                                if let Err(e) = stream_res {
                                    scan_failed = Some(e);
                                }
                                if !settings.keep_remote_agent {
                                    ssh::cleanup_remote_probe(&session, &remote_bin).await;
                                }
                            }
                            Err(e) => scan_failed = Some(e),
                        }
                        let _ = session
                            .disconnect(russh::Disconnect::ByApplication, "scan done", "en")
                            .await;
                    }
                    Err(e) => scan_failed = Some(e.message),
                }
            }
        }

        // 3. Run Local PC scan (side-by-side comparison using native host sni-probe)
        if input.include_local && !cancel_flag.load(Ordering::SeqCst) {
            let local_bin_name = if cfg!(windows) {
                "sni-probe-local.exe"
            } else {
                "sni-probe-local"
            };
            let local_bin = probes_dir.join(local_bin_name);
            if let Err(arch_err) = verify_local_probe_arch(&local_bin) {
                emit_ev(UiScanEvent {
                    scan_id: scan_id.clone(),
                    event_type: "error".into(),
                    vantage: Some("local".into()),
                    domain: None,
                    stage: Some("local_probe".into()),
                    completed: None,
                    total: Some(total_targets),
                    message: Some(arch_err),
                    result: None,
                });
            } else if local_bin.exists() {
                emit_ev(UiScanEvent {
                    scan_id: scan_id.clone(),
                    event_type: "status".into(),
                    vantage: Some("local".into()),
                    domain: None,
                    stage: Some("local_probe".into()),
                    completed: Some(0),
                    total: Some(total_targets),
                    message: Some("Running Local PC uTLS Chrome probe side by side...".into()),
                    result: None,
                });

                let job = serde_json::json!({
                    "domains": domains,
                    "vantage": "local",
                    "workers": workers,
                    "timeoutSec": timeout_sec,
                    "tcpAttempts": 3,
                    "dohUrl": settings.doh_url,
                    "foreignHost": foreign_server.as_ref().map(|f| f.host.clone()).unwrap_or_default(),
                    "foreignPort": active_foreign_port.unwrap_or(443),
                    "foreignAsn": foreign_server.as_ref().and_then(|f| f.asn),
                    "foreignCountry": foreign_server.as_ref().and_then(|f| f.country.clone()).unwrap_or_default(),
                    "realityMode": foreign_server.as_ref().map(|f| f.reality_mode.clone()).unwrap_or_else(|| "existing_xray".into()),
                    "realityAttempts": reality_attempts,
                    "payloadBytes": 512 * 1024,
                    "weights": settings.weights
                });

                if let Ok(mut child) = Command::new(&local_bin)
                    .arg("scan")
                    .stdin(std::process::Stdio::piped())
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::null())
                    .spawn()
                {
                    if let Some(mut stdin) = child.stdin.take() {
                        let _ = stdin.write_all(job.to_string().as_bytes()).await;
                        let _ = stdin.shutdown().await;
                    }
                    if let Some(stdout) = child.stdout.take() {
                        let mut lines = BufReader::new(stdout).lines();
                        while let Ok(Some(line)) = lines.next_line().await {
                            if cancel_flag.load(Ordering::SeqCst) {
                                let _ = child.kill().await;
                                break;
                            }
                            if let Ok(ev) = parse_probe_line(&line) {
                                if ev.event_type == "result" {
                                    if let Some(p) = ev.result {
                                        let saved = process_probe_result(
                                            &scan_id,
                                            p,
                                            &line,
                                            &sni_map,
                                            &db,
                                            &asn_db,
                                        );
                                        emit_ev(UiScanEvent {
                                            scan_id: scan_id.clone(),
                                            event_type: "result".into(),
                                            vantage: Some("local".into()),
                                            domain: Some(saved.domain.clone()),
                                            stage: None,
                                            completed: ev.completed,
                                            total: ev.total,
                                            message: None,
                                            result: Some(saved),
                                        });
                                    }
                                }
                            }
                        }
                    }
                    let _ = child.wait().await;
                }
            }
        }

        // Stop foreign responder cleanly
        if let Some(guard) = responder_guard {
            guard.stop();
        }

        let final_status = if cancel_flag.load(Ordering::SeqCst) {
            "cancelled"
        } else if scan_failed.is_some() {
            "failed"
        } else {
            "completed"
        };

        if let Ok(g) = db.lock() {
            let _ = g.finish_scan(&scan_id, final_status, scan_failed.as_deref());
        }

        emit_ev(UiScanEvent {
            scan_id: scan_id.clone(),
            event_type: "done".into(),
            vantage: None,
            domain: None,
            stage: Some(final_status.into()),
            completed: Some(total_targets),
            total: Some(total_targets),
            message: scan_failed,
            result: None,
        });
    });

    Ok(scan_id_ret)
}

pub async fn run_foreign_discover(
    app: AppHandle,
    db: Arc<Mutex<Database>>,
    input: DiscoverStartInput,
) -> Result<(), String> {
    let (settings, servers) = {
        let g = db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (g.get_settings()?, g.list_servers()?)
    };

    let wanted = input.server_id.clone().filter(|id| !id.is_empty());
    let foreign_server = servers
        .into_iter()
        .find(|s| s.role == "foreign" && wanted.as_ref().map_or(true, |id| &s.id == id))
        .ok_or_else(|| {
            "Discover mode runs on the Foreign VPS. Please add and test a Foreign VPS first."
                .to_string()
        })?;

    let probes_dir = resolve_probes_dir(&app);
    let rate_limit = input.rate_limit.unwrap_or(settings.discover_rate_limit);
    let timeout_sec = input.timeout_sec.unwrap_or(3);

    tauri::async_runtime::spawn(async move {
        let emit_ev = |ev: UiDiscoverEvent| {
            let _ = app.emit("discover:event", ev);
        };

        match ssh::connect_ssh(&foreign_server, false).await {
            Ok((session, _)) => {
                match ssh::ensure_remote_probe(&session, &probes_dir).await {
                    Ok(remote_bin) => {
                        let job = serde_json::json!({
                            "cidr": input.cidr,
                            "rateLimit": rate_limit,
                            "timeoutSec": timeout_sec,
                            "workers": 16
                        });
                        let res = ssh::run_remote_probe_stream(
                            &session,
                            &remote_bin,
                            "discover",
                            &job.to_string(),
                            |line| {
                                if let Ok(ev) = parse_probe_line(&line) {
                                    match ev.event_type.as_str() {
                                        "discover" => emit_ev(UiDiscoverEvent {
                                            event_type: "discover".into(),
                                            completed: ev.completed,
                                            total: ev.total,
                                            message: None,
                                            result: ev.discover_result,
                                        }),
                                        "progress" => emit_ev(UiDiscoverEvent {
                                            event_type: "progress".into(),
                                            completed: ev.completed,
                                            total: ev.total,
                                            message: None,
                                            result: None,
                                        }),
                                        "error" => emit_ev(UiDiscoverEvent {
                                            event_type: "error".into(),
                                            completed: ev.completed,
                                            total: ev.total,
                                            message: ev.message,
                                            result: None,
                                        }),
                                        _ => {}
                                    }
                                }
                            },
                        )
                        .await;
                        if let Err(e) = res {
                            emit_ev(UiDiscoverEvent {
                                event_type: "error".into(),
                                completed: None,
                                total: None,
                                message: Some(e),
                                result: None,
                            });
                        }
                        if !settings.keep_remote_agent {
                            ssh::cleanup_remote_probe(&session, &remote_bin).await;
                        }
                    }
                    Err(e) => emit_ev(UiDiscoverEvent {
                        event_type: "error".into(),
                        completed: None,
                        total: None,
                        message: Some(e),
                        result: None,
                    }),
                }
                let _ = session
                    .disconnect(russh::Disconnect::ByApplication, "discover done", "en")
                    .await;
            }
            Err(e) => emit_ev(UiDiscoverEvent {
                event_type: "error".into(),
                completed: None,
                total: None,
                message: Some(e.message),
                result: None,
            }),
        }

        emit_ev(UiDiscoverEvent {
            event_type: "done".into(),
            completed: None,
            total: None,
            message: None,
            result: None,
        });
    });

    Ok(())
}

/// Verifies that the bundled `sni-probe-local` binary matches the running app's
/// OS and CPU architecture (Mach-O on macOS, ELF on Linux, PE on Windows) so a
/// mismatched binary never fails silently on "Your PC".
pub fn verify_local_probe_arch(path: &std::path::Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!(
            "Local probe binary missing at {}. Reinstall Jafar for {}/{}.",
            path.display(),
            std::env::consts::OS,
            std::env::consts::ARCH
        ));
    }
    let bytes = std::fs::read(path)
        .map_err(|e| format!("Cannot read local probe {}: {}", path.display(), e))?;
    if bytes.len() < 64 {
        return Err("Local probe binary is truncated or corrupt.".into());
    }

    let (bin_os, bin_arch) = detect_binary_os_arch(&bytes)?;
    let want_os = std::env::consts::OS;
    let want_arch = std::env::consts::ARCH;
    if bin_os != want_os || (bin_arch != want_arch && bin_arch != "universal") {
        return Err(format!(
            "Local probe architecture mismatch: app is {}/{}, but sni-probe-local is {}/{}.",
            want_os, want_arch, bin_os, bin_arch
        ));
    }
    Ok(())
}

fn detect_binary_os_arch(b: &[u8]) -> Result<(&'static str, &'static str), String> {
    // ELF (Linux)
    if b.len() >= 20 && &b[0..4] == b"\x7fELF" {
        let machine = u16::from_le_bytes([b[18], b[19]]);
        let arch = match machine {
            0x3E => "x86_64",
            0xB7 => "aarch64",
            _ => "unknown",
        };
        return Ok(("linux", arch));
    }
    // Mach-O 64-bit little-endian (macOS)
    if b.len() >= 8 && b[0..4] == [0xCF, 0xFA, 0xED, 0xFE] {
        let cputype = u32::from_le_bytes([b[4], b[5], b[6], b[7]]);
        let arch = match cputype {
            0x0100_0007 => "x86_64",
            0x0100_000C => "aarch64",
            _ => "unknown",
        };
        return Ok(("macos", arch));
    }
    // Mach-O Universal Fat binary
    if b.len() >= 4 && (b[0..4] == [0xCA, 0xFE, 0xBA, 0xBE] || b[0..4] == [0xBE, 0xBA, 0xFE, 0xCA]) {
        return Ok(("macos", "universal"));
    }
    // PE (Windows)
    if b.len() >= 64 && &b[0..2] == b"MZ" {
        let pe_off = u32::from_le_bytes([b[60], b[61], b[62], b[63]]) as usize;
        if b.len() >= pe_off + 6 && &b[pe_off..pe_off + 4] == b"PE\0\0" {
            let machine = u16::from_le_bytes([b[pe_off + 4], b[pe_off + 5]]);
            let arch = match machine {
                0x8664 => "x86_64",
                0xAA64 => "aarch64",
                _ => "unknown",
            };
            return Ok(("windows", arch));
        }
    }
    Err("Unrecognized executable format for sni-probe-local.".into())
}
