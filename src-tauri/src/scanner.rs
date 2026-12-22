use std::collections::{HashMap, HashSet};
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
use crate::models::{DiscoverStartInput, ScanResult, ScanStartInput, ScoringWeights, Server};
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

/// Only one scan runs at a time: a second one would share the cancel flag and
/// fight over the responder port. Freed when dropped, also after a panic.
struct ScanSlot;

static SCAN_RUNNING: AtomicBool = AtomicBool::new(false);

impl ScanSlot {
    fn take() -> Result<Self, String> {
        if SCAN_RUNNING.swap(true, Ordering::SeqCst) {
            return Err("A scan is already running. Wait for it to finish or cancel it.".into());
        }
        Ok(ScanSlot)
    }
}

impl Drop for ScanSlot {
    fn drop(&mut self) {
        SCAN_RUNNING.store(false, Ordering::SeqCst);
    }
}

/// Picks the domains for the REALITY path test: the best 50 foreign and the
/// best 50 Iranian ones, so neither group crowds out the other.
fn second_pass(mut list: Vec<(String, f64, bool)>, iranian: &HashSet<String>) -> Vec<String> {
    list.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let (mut ir, mut foreign) = (0, 0);
    list.into_iter()
        .filter(|(domain, _, eligible)| {
            let n = if iranian.contains(domain) { &mut ir } else { &mut foreign };
            if *eligible {
                *n += 1;
            }
            *eligible && *n <= 50
        })
        .map(|x| x.0)
        .collect()
}

/// Finds the server a scan should use: the given one, the first of that role
/// when none is named, or None for "" (the user deselected them all).
fn pick_server(servers: &[Server], role: &str, id: Option<&str>) -> Result<Option<Server>, String> {
    if id == Some("") {
        return Ok(None);
    }
    let found = servers
        .iter()
        .find(|s| s.role == role && id.map_or(true, |id| s.id == id))
        .cloned();
    if found.is_none() && id.is_some() {
        return Err("The selected server no longer exists. Pick another one.".into());
    }
    Ok(found)
}

/// The probe scores a domain before anyone knows which network its address
/// belongs to (the ASN table lives here) and leaves both network parts neutral:
/// proximity 0.4, non-CDN 1.0. The score is a weighted sum, so the real values
/// are applied here as a correction. Keep in step with
/// probe/internal/scoring/scoring.go and core/webapi/asnscore.go.
fn apply_asn_score(r: &mut ScanResult, w: &ScoringWeights, foreign: Option<&Server>) {
    let Some(asn) = r.asn else { return };
    if !r.eligible {
        return;
    }
    let sum = |w: &ScoringWeights| {
        w.reality_success + w.latency_jitter + w.asn_proximity + w.non_cdn + w.no_redirect + w.stability
    };
    let defaults = ScoringWeights::default();
    let w = if sum(w) > 0.0 { w } else { &defaults };

    let same_asn = foreign.and_then(|f| f.asn) == Some(asn);
    let same_country = match (foreign.and_then(|f| f.country.as_deref()), r.country.as_deref()) {
        (Some(a), Some(b)) => !a.is_empty() && a.eq_ignore_ascii_case(b),
        _ => false,
    };
    let proximity = if same_asn {
        1.0
    } else if same_country {
        0.75
    } else {
        0.35
    };
    let (non_cdn, note) = if same_asn {
        (1.0, "exact ASN match")
    } else if r.is_cdn {
        (0.2, "CDN")
    } else {
        (1.0, "direct origin")
    };
    let score = r.score
        + 100.0 * ((proximity - 0.4) * w.asn_proximity + (non_cdn - 1.0) * w.non_cdn) / sum(w);
    r.score = (score.clamp(0.0, 100.0) * 10.0).round() / 10.0;

    const CLEAN: &str = "clean TLS 1.3+h2";
    let reason = r.recommendation_reason.take().unwrap_or_default();
    r.recommendation_reason = Some(if reason.is_empty() {
        note.to_string()
    } else if let Some(head) = reason.strip_suffix(CLEAN) {
        format!("{}{} · {}", head, note, CLEAN)
    } else {
        format!("{} · {}", reason, note)
    });
}

fn process_probe_result(
    scan_id: &str,
    probe: SniProbeResult,
    raw_line: &str,
    sni_map: &HashMap<String, String>,
    db: &Arc<Mutex<Database>>,
    asn_db: &Arc<AsnDb>,
    weights: &ScoringWeights,
    foreign: Option<&Server>,
) -> ScanResult {
    let primary_ip = probe.resolved_ips.first().cloned();
    let asn_info = primary_ip
        .as_deref()
        .and_then(|ip| asn_db.lookup_ipv4(ip));

    // Scoring is computed in the shared Go core (probe/internal/scoring);
    // Tauri enriches with offline ASN metadata and persists/displays the scored result.
    let mut result = ScanResult {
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
    apply_asn_score(&mut result, weights, foreign);

    if let Ok(g) = db.lock() {
        let _ = g.insert_scan_result(&result, raw_line);
    }
    result
}

/// Runs the bundled probe on this computer and hands over its output lines.
/// Returns Ok after a cancel, which also stops the probe.
async fn run_local_probe(
    bin: &std::path::Path,
    job: &str,
    cancel: &AtomicBool,
    mut on_line: impl FnMut(&str),
) -> Result<(), String> {
    let mut child = Command::new(bin)
        .arg("scan")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Failed to start the local probe: {}", e))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(job.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }
    let stdout = child.stdout.take().ok_or("The local probe has no output")?;
    let mut lines = BufReader::new(stdout).lines();
    loop {
        tokio::select! {
            line = lines.next_line() => match line {
                Ok(Some(line)) => on_line(&line),
                _ => break,
            },
            _ = tokio::time::sleep(std::time::Duration::from_millis(250)) => {}
        }
        if cancel.load(Ordering::SeqCst) {
            let _ = child.kill().await;
            return Ok(());
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!("The local probe stopped unexpectedly ({})", status));
    }
    Ok(())
}

pub async fn run_full_scan(
    app: AppHandle,
    db: Arc<Mutex<Database>>,
    asn_db: Arc<AsnDb>,
    cancel_flag: Arc<AtomicBool>,
    input: ScanStartInput,
) -> Result<String, String> {
    let slot = ScanSlot::take()?;
    cancel_flag.store(false, Ordering::SeqCst);

    let (settings, servers, snis) = {
        let g = db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (g.get_settings()?, g.list_servers()?, g.list_snis()?)
    };

    let iran_server = pick_server(&servers, "iran", input.iran_server_id.as_deref())?;
    let foreign_server = pick_server(&servers, "foreign", input.foreign_server_id.as_deref())?;

    if iran_server.is_none() && !input.include_local {
        return Err(
            "Configure an Iran VPS in Servers or enable Local PC mode to run a scan.".to_string(),
        );
    }

    let iranian: HashSet<String> = snis
        .iter()
        .filter(|s| s.domain.ends_with(".ir") || s.tags.iter().any(|t| t == "iran"))
        .map(|s| s.domain.clone())
        .collect();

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
        let _slot = slot;
        let emit_ev = |ev: UiScanEvent| {
            let _ = app.emit("scan:event", ev);
        };

        // 1. Start optional Foreign temporary responder if configured
        let mut responder_guard = None;
        let mut active_foreign_port = foreign_server.as_ref().map(|f| f.reality_port);
        // Without a responder there is nothing to test the REALITY path
        // against: every domain would fail and be remembered as blocked.
        let mut test_path = foreign_server.is_some();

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
                        test_path = false;
                        emit_ev(UiScanEvent {
                            scan_id: scan_id.clone(),
                            event_type: "error".into(),
                            vantage: Some("foreign_vps".into()),
                            domain: None,
                            stage: Some("responder".into()),
                            completed: None,
                            total: Some(total_targets),
                            message: Some(format!(
                                "REALITY path test skipped. The test responder did not start on {}: {}",
                                f_srv.host, e
                            )),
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
                                let use_two_pass = domains.len() > 60 && test_path;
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
                                    "foreignHost": if use_two_pass || !test_path {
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

                                let mut stream_res = ssh::run_remote_probe_stream(
                                    &session,
                                    &remote_bin,
                                    "scan",
                                    &job_str,
                                    &cancel_flag,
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
                                                        let saved = process_probe_result(
                                                            &scan_id,
                                                            p,
                                                            &line,
                                                            &sni_map,
                                                            &db,
                                                            &asn_db,
                                                            &settings.weights,
                                                            foreign_server.as_ref(),
                                                        );
                                                        if let Ok(mut list) = pass1_results_cb.lock() {
                                                            list.push((saved.domain.clone(), saved.score, saved.eligible));
                                                        }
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

                                // Pass 2: full REALITY path test on the best eligible domains
                                if stream_res.is_ok() && use_two_pass && !cancel_flag.load(Ordering::SeqCst) {
                                    let top_domains: Vec<String> = {
                                        let list = pass1_results.lock().map(|g| g.clone()).unwrap_or_default();
                                        second_pass(list, &iranian)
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
                                        stream_res = ssh::run_remote_probe_stream(
                                            &session,
                                            &remote_bin,
                                            "scan",
                                            &job2.to_string(),
                                            &cancel_flag,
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
                                                                &settings.weights,
                                                                foreign_server.as_ref(),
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
                if iran_server.is_none() {
                    scan_failed = Some(arch_err.clone());
                }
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
            } else {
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
                    "foreignHost": foreign_server.as_ref().filter(|_| test_path).map(|f| f.host.clone()).unwrap_or_default(),
                    "foreignPort": active_foreign_port.unwrap_or(443),
                    "foreignAsn": foreign_server.as_ref().and_then(|f| f.asn),
                    "foreignCountry": foreign_server.as_ref().and_then(|f| f.country.clone()).unwrap_or_default(),
                    "realityMode": foreign_server.as_ref().map(|f| f.reality_mode.clone()).unwrap_or_else(|| "existing_xray".into()),
                    "realityAttempts": reality_attempts,
                    "payloadBytes": 512 * 1024,
                    "weights": settings.weights
                });

                let local_res = run_local_probe(&local_bin, &job.to_string(), &cancel_flag, |line| {
                    let Ok(ev) = parse_probe_line(line) else { return };
                    let Some(p) = ev.result.filter(|_| ev.event_type == "result") else { return };
                    let saved = process_probe_result(
                        &scan_id,
                        p,
                        line,
                        &sni_map,
                        &db,
                        &asn_db,
                        &settings.weights,
                        foreign_server.as_ref(),
                    );
                    if iran_server.is_none() {
                        if let (Ok(g), Some(c)) = (db.lock(), ev.completed) {
                            let _ = g.update_scan_progress(&scan_id, c);
                        }
                    }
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
                })
                .await;
                if let Err(e) = local_res {
                    if iran_server.is_none() {
                        scan_failed = Some(e.clone());
                    }
                    emit_ev(UiScanEvent {
                        scan_id: scan_id.clone(),
                        event_type: "error".into(),
                        vantage: Some("local".into()),
                        domain: None,
                        stage: Some("local_probe".into()),
                        completed: None,
                        total: Some(total_targets),
                        message: Some(e),
                        result: None,
                    });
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
                            &AtomicBool::new(false),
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

#[cfg(test)]
mod tests {
    use super::*;

    fn server(id: &str, role: &str) -> Server {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": id, "role": role, "host": "h", "port": 22, "username": "root",
            "authType": "key", "keyPath": null, "hasSecret": false, "hostKeyFingerprint": null,
            "hostKeyAlgorithm": null, "realityMode": "temp_responder", "realityPort": 443,
            "asn": 24940, "org": null, "country": "DE", "lastConnectedAt": null,
            "createdAt": "", "updatedAt": ""
        }))
        .expect("server")
    }

    fn row(asn: u32, country: &str, is_cdn: bool) -> ScanResult {
        serde_json::from_value(serde_json::json!({
            "id": "", "scanId": "", "domain": "x.example", "vantage": "iran_vps", "eligible": true,
            "score": 80.0, "recommendationReason": "40ms RTT · clean TLS 1.3+h2", "resolvedIps": [],
            "asn": asn, "country": country, "isCdn": is_cdn, "certValid": true, "certSanMatch": true,
            "ocspStapling": false, "httpRedirectCrossDomain": false, "createdAt": ""
        }))
        .expect("row")
    }

    // Same cases as TestSecondPass in core/webapi.
    #[test]
    fn second_pass_keeps_room_for_both_groups() {
        let mut list = vec![("bad.ir".to_string(), 100.0, false)];
        for i in 0..70 {
            list.push((format!("f{i}.example"), 90.0 - i as f64 / 10.0, true));
            list.push((format!("i{i}.ir"), 40.0 - i as f64 / 10.0, true));
        }
        let iranian = list.iter().filter(|x| x.0.ends_with(".ir")).map(|x| x.0.clone()).collect();
        let got = second_pass(list, &iranian);
        assert_eq!(got.len(), 100);
        assert_eq!(got.iter().filter(|d| iranian.contains(*d)).count(), 50);
        assert_eq!((got[0].as_str(), got[50].as_str()), ("f0.example", "i0.ir"));
        assert!(!got.contains(&"bad.ir".to_string()));
    }

    // Same cases and numbers as TestAsnScore in core/webapi.
    #[test]
    fn asn_score() {
        let de = server("f1", "foreign");
        let w = ScoringWeights::default();
        for (mut r, sv, score, reason) in [
            (row(24940, "DE", false), Some(&de), 89.0, "40ms RTT · exact ASN match · clean TLS 1.3+h2"),
            (row(1, "DE", false), Some(&de), 85.3, "40ms RTT · direct origin · clean TLS 1.3+h2"),
            (row(13335, "US", true), Some(&de), 69.7, "40ms RTT · CDN · clean TLS 1.3+h2"),
            (row(1, "DE", false), None, 79.3, "40ms RTT · direct origin · clean TLS 1.3+h2"),
        ] {
            apply_asn_score(&mut r, &w, sv);
            assert_eq!((r.score, r.recommendation_reason.as_deref()), (score, Some(reason)));
        }
        let mut bad = row(24940, "DE", false);
        bad.eligible = false;
        bad.score = 0.0;
        apply_asn_score(&mut bad, &w, Some(&de));
        assert_eq!(bad.score, 0.0);
    }

    #[test]
    fn picks_the_selected_server() {
        let list = [server("i1", "iran"), server("i2", "iran"), server("f1", "foreign")];
        let id = |want| pick_server(&list, "iran", want).map(|s| s.map(|s| s.id));
        assert_eq!(id(None), Ok(Some("i1".into())));
        assert_eq!(id(Some("i2")), Ok(Some("i2".into())));
        assert_eq!(id(Some("")), Ok(None));
        assert!(id(Some("f1")).is_err() && id(Some("gone")).is_err());
    }

    #[test]
    fn one_scan_at_a_time() {
        let first = ScanSlot::take().expect("free");
        assert!(ScanSlot::take().is_err());
        drop(first);
        assert!(ScanSlot::take().is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn local_probe_cancel_and_exit_code() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("jafar-probe-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = |name: &str, body: &str| {
            let p = dir.join(name);
            std::fs::write(&p, format!("#!/bin/sh\n{}\n", body)).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p
        };
        let (silent, broken, good) = (script("a", "exec sleep 20"), script("b", "exit 3"), script("c", "echo hi"));
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let started = std::time::Instant::now();
            assert!(run_local_probe(&silent, "{}", &AtomicBool::new(true), |_| {}).await.is_ok());
            assert!(started.elapsed().as_secs() < 5, "cancel must not wait for output");
            let off = AtomicBool::new(false);
            assert!(run_local_probe(&broken, "{}", &off, |_| {}).await.is_err());
            let mut got = Vec::new();
            assert!(run_local_probe(&good, "{}", &off, |l| got.push(l.to_string())).await.is_ok());
            assert_eq!(got, ["hi"]);
        });
        let _ = std::fs::remove_dir_all(&dir);
    }
}
