use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use russh::client::{self, Config, Handle, Handler};
use russh::keys::key::PrivateKeyWithHashAlg;
use russh::keys::{decode_secret_key, load_secret_key, HashAlg, PublicKey};
use russh::{ChannelMsg, Disconnect};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

use crate::keychain;
use crate::models::Server;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTestResponse {
    pub status: String, // "ok" | "tofu_challenge" | "host_key_changed" | "error"
    pub fingerprint: Option<String>,
    pub algorithm: Option<String>,
    pub expected_fingerprint: Option<String>,
    pub remote_arch: Option<String>,
    #[serde(default)]
    pub failed_stage: Option<String>, // "reach" | "tofu" | "auth" | "agent"
    #[serde(default)]
    pub error_code: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshKeyInspection {
    pub valid: bool,
    pub encrypted: bool,
    pub is_public_key: bool,
    pub error_code: Option<String>,
    pub message: String,
}

fn ssh_err(stage: &str, code: &str, msg: impl Into<String>) -> SshTestResponse {
    SshTestResponse {
        status: "error".into(),
        fingerprint: None,
        algorithm: None,
        expected_fingerprint: None,
        remote_arch: None,
        failed_stage: Some(stage.into()),
        error_code: Some(code.into()),
        message: msg.into(),
    }
}

pub fn inspect_ssh_key(path_or_pem: &str, is_inline: bool) -> SshKeyInspection {
    let raw = if is_inline {
        path_or_pem.to_string()
    } else {
        let resolved = expand_tilde(path_or_pem);
        match std::fs::read_to_string(&resolved) {
            Ok(s) => s,
            Err(e) => {
                return SshKeyInspection {
                    valid: false,
                    encrypted: false,
                    is_public_key: false,
                    error_code: Some("key_not_found".into()),
                    message: format!("Cannot read key file {}: {}", resolved.display(), e),
                };
            }
        }
    };
    let trimmed = raw.trim();
    if trimmed.starts_with("ssh-ed25519 ")
        || trimmed.starts_with("ssh-rsa ")
        || trimmed.starts_with("ecdsa-sha2-")
        || trimmed.starts_with("sk-ssh-")
        || (!is_inline && path_or_pem.ends_with(".pub"))
    {
        return SshKeyInspection {
            valid: false,
            encrypted: false,
            is_public_key: true,
            error_code: Some("public_key_selected".into()),
            message: "This is a public key (.pub). Select the matching private key instead.".into(),
        };
    }
    if !trimmed.contains("PRIVATE KEY") {
        return SshKeyInspection {
            valid: false,
            encrypted: false,
            is_public_key: false,
            error_code: Some("invalid_key".into()),
            message: "Not a valid SSH private key file.".into(),
        };
    }
    match decode_secret_key(trimmed, None) {
        Ok(_) => SshKeyInspection {
            valid: true,
            encrypted: false,
            is_public_key: false,
            error_code: None,
            message: "Private key ready.".into(),
        },
        Err(e) => {
            let es = e.to_string().to_lowercase();
            if es.contains("encrypted") || es.contains("passphrase") || es.contains("password") || trimmed.contains("ENCRYPTED") {
                SshKeyInspection {
                    valid: true,
                    encrypted: true,
                    is_public_key: false,
                    error_code: Some("key_needs_passphrase".into()),
                    message: "Key file is encrypted and needs a passphrase.".into(),
                }
            } else {
                SshKeyInspection {
                    valid: false,
                    encrypted: false,
                    is_public_key: false,
                    error_code: Some("invalid_key".into()),
                    message: format!("Invalid private key: {}", e),
                }
            }
        }
    }
}

pub fn list_local_ssh_keys() -> Vec<String> {
    let mut out = Vec::new();
    let Some(home) = dirs::home_dir() else {
        return out;
    };
    let ssh_dir = home.join(".ssh");
    let Ok(entries) = std::fs::read_dir(&ssh_dir) else {
        return out;
    };
    for ent in entries.flatten() {
        let p = ent.path();
        if !p.is_file() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".pub")
            || name == "known_hosts"
            || name == "known_hosts.old"
            || name == "config"
            || name == "authorized_keys"
            || name.starts_with('.')
        {
            continue;
        }
        if let Ok(head) = std::fs::read_to_string(&p) {
            if head.contains("PRIVATE KEY") {
                out.push(format!("~/.ssh/{}", name));
            }
        }
    }
    out.sort();
    out
}

#[derive(Debug, Clone)]
enum TofuOutcome {
    Matched,
    NewKey { fingerprint: String, algorithm: String },
    Changed { expected: String, actual: String, algorithm: String },
}

pub struct TofuHandler {
    expected_fingerprint: Option<String>,
    trust_new_host: bool,
    outcome: Arc<Mutex<Option<TofuOutcome>>>,
}

#[async_trait]
impl Handler for TofuHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        let fp = server_public_key.fingerprint(HashAlg::Sha256).to_string();
        let alg = server_public_key.algorithm().as_str().to_string();

        match &self.expected_fingerprint {
            None => {
                *self.outcome.lock().unwrap() = Some(TofuOutcome::NewKey {
                    fingerprint: fp,
                    algorithm: alg,
                });
                Ok(self.trust_new_host)
            }
            Some(expected) if expected == &fp => {
                *self.outcome.lock().unwrap() = Some(TofuOutcome::Matched);
                Ok(true)
            }
            Some(expected) => {
                *self.outcome.lock().unwrap() = Some(TofuOutcome::Changed {
                    expected: expected.clone(),
                    actual: fp,
                    algorithm: alg,
                });
                Ok(false)
            }
        }
    }
}

fn expand_tilde(path: &str) -> PathBuf {
    if let Some(stripped) = path.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(stripped);
        }
    }
    PathBuf::from(path)
}

pub async fn connect_ssh(
    server: &Server,
    trust_new_host: bool,
) -> Result<(Handle<TofuHandler>, Option<(String, String)>), SshTestResponse> {
    let secret = keychain::get_server_secret(&server.id).unwrap_or(None);
    let inline_key = keychain::get_inline_key(&server.id).unwrap_or(None);
    connect_ssh_with_creds(server, trust_new_host, secret, inline_key).await
}

pub async fn connect_ssh_with_creds(
    server: &Server,
    trust_new_host: bool,
    secret_override: Option<String>,
    inline_key_override: Option<String>,
) -> Result<(Handle<TofuHandler>, Option<(String, String)>), SshTestResponse> {
    let addr = format!("{}:{}", server.host, server.port);

    // Stage 1: Real TCP reachability check so "Port closed" vs "Host timeout" is exact.
    match tokio::time::timeout(
        Duration::from_secs(8),
        tokio::net::TcpStream::connect(addr.as_str()),
    )
    .await
    {
        Ok(Ok(_stream)) => {}
        Ok(Err(e)) => {
            if e.kind() == std::io::ErrorKind::ConnectionRefused {
                return Err(ssh_err(
                    "reach",
                    "port_closed",
                    format!("Port {} closed on {}", server.port, server.host),
                ));
            }
            return Err(ssh_err(
                "reach",
                "host_unreachable",
                format!("Host not reachable ({}): {}", server.host, e),
            ));
        }
        Err(_) => {
            return Err(ssh_err(
                "reach",
                "host_timeout",
                format!("Host not reachable (timeout) at {}:{}", server.host, server.port),
            ));
        }
    }

    let config = Arc::new(Config {
        inactivity_timeout: Some(Duration::from_secs(60)),
        keepalive_interval: Some(Duration::from_secs(15)),
        ..Default::default()
    });

    let outcome = Arc::new(Mutex::new(None));
    let handler = TofuHandler {
        expected_fingerprint: server.host_key_fingerprint.clone(),
        trust_new_host,
        outcome: outcome.clone(),
    };

    // Stage 2: Real SSH handshake & TOFU host key check.
    let connect_res = tokio::time::timeout(
        Duration::from_secs(12),
        client::connect(config, addr.as_str(), handler),
    )
    .await;

    let mut session = match connect_res {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => {
            if let Some(out) = outcome.lock().unwrap().clone() {
                match out {
                    TofuOutcome::NewKey {
                        fingerprint,
                        algorithm,
                    } => {
                        return Err(SshTestResponse {
                            status: "tofu_challenge".into(),
                            fingerprint: Some(fingerprint),
                            algorithm: Some(algorithm),
                            expected_fingerprint: None,
                            remote_arch: None,
                            failed_stage: Some("tofu".into()),
                            error_code: Some("tofu_challenge".into()),
                            message: "First connection: verify and trust the SSH host key fingerprint.".into(),
                        });
                    }
                    TofuOutcome::Changed {
                        expected,
                        actual,
                        algorithm,
                    } => {
                        return Err(SshTestResponse {
                            status: "host_key_changed".into(),
                            fingerprint: Some(actual),
                            algorithm: Some(algorithm),
                            expected_fingerprint: Some(expected),
                            remote_arch: None,
                            failed_stage: Some("tofu".into()),
                            error_code: Some("host_key_changed".into()),
                            message: "Host key changed! Possible MITM attack or server reinstall.".into(),
                        });
                    }
                    TofuOutcome::Matched => {}
                }
            }
            let es = e.to_string().to_lowercase();
            if es.contains("version") || es.contains("banner") || es.contains("eof") || es.contains("protocol") {
                return Err(ssh_err(
                    "tofu",
                    "not_ssh",
                    format!("Not an SSH server on {}:{}", server.host, server.port),
                ));
            }
            return Err(ssh_err(
                "tofu",
                "ssh_handshake_failed",
                format!("SSH handshake failed: {}", e),
            ));
        }
        Err(_) => {
            return Err(ssh_err(
                "reach",
                "host_timeout",
                format!("Host not reachable (timeout) at {}:{}", server.host, server.port),
            ));
        }
    };

    let new_tofu = match outcome.lock().unwrap().clone() {
        Some(TofuOutcome::NewKey {
            fingerprint,
            algorithm,
        }) => Some((fingerprint, algorithm)),
        _ => None,
    };

    // Stage 3: Real authentication (password, key file, or inline keychain key).
    let auth_ok = if server.auth_type == "key" {
        let pass_opt = secret_override
            .as_deref()
            .filter(|s| !s.is_empty());
        let key_pair = if let Some(ref pem) = inline_key_override.as_deref().filter(|s| !s.trim().is_empty()) {
            let insp = inspect_ssh_key(pem, true);
            if insp.is_public_key {
                return Err(ssh_err("auth", "public_key_selected", insp.message));
            }
            decode_secret_key(pem.trim(), pass_opt).map_err(|e| {
                if insp.encrypted && pass_opt.is_none() {
                    ssh_err("auth", "key_needs_passphrase", "Key file needs a passphrase")
                } else if insp.encrypted {
                    ssh_err("auth", "wrong_passphrase", "Wrong passphrase")
                } else {
                    ssh_err("auth", "invalid_key", format!("Invalid SSH key: {}", e))
                }
            })?
        } else {
            let key_path = server
                .key_path
                .as_deref()
                .unwrap_or("~/.ssh/id_ed25519");
            let insp = inspect_ssh_key(key_path, false);
            if insp.is_public_key {
                return Err(ssh_err("auth", "public_key_selected", insp.message));
            }
            if !insp.valid {
                return Err(ssh_err(
                    "auth",
                    insp.error_code.as_deref().unwrap_or("key_not_found"),
                    insp.message,
                ));
            }
            let resolved = expand_tilde(key_path);
            load_secret_key(&resolved, pass_opt).map_err(|e| {
                if insp.encrypted && pass_opt.is_none() {
                    ssh_err("auth", "key_needs_passphrase", "Key file needs a passphrase")
                } else if insp.encrypted {
                    ssh_err("auth", "wrong_passphrase", "Wrong passphrase")
                } else {
                    ssh_err("auth", "invalid_key", format!("Failed to load SSH key: {}", e))
                }
            })?
        };
        let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(key_pair), None)
            .map_err(|e| ssh_err("auth", "invalid_key", format!("SSH key hash error: {}", e)))?;
        session
            .authenticate_publickey(&server.username, key_with_alg)
            .await
            .map_err(|e| ssh_err("auth", "key_rejected", format!("Key rejected by server: {}", e)))?
    } else {
        let pwd = secret_override.unwrap_or_default();
        session
            .authenticate_password(&server.username, pwd)
            .await
            .map_err(|e| ssh_err("auth", "wrong_password", format!("Wrong password: {}", e)))?
    };

    if !auth_ok {
        if server.auth_type == "key" {
            return Err(ssh_err("auth", "key_rejected", "Key rejected by server"));
        }
        return Err(ssh_err("auth", "wrong_password", "Wrong password"));
    }

    Ok((session, new_tofu))
}

pub async fn exec_capture(session: &Handle<TofuHandler>, cmd: &str) -> Result<String, String> {
    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Failed to open SSH channel: {}", e))?;
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| format!("SSH exec failed: {}", e))?;

    let mut output = Vec::new();
    while let Some(msg) = channel.wait().await {
        match msg {
            ChannelMsg::Data { data } => output.extend_from_slice(&data),
            ChannelMsg::ExitStatus { .. } => {}
            _ => {}
        }
    }
    Ok(String::from_utf8_lossy(&output).trim().to_string())
}

pub async fn test_server_ssh(
    server: &Server,
    trust_new_host: bool,
) -> (SshTestResponse, Option<(String, String)>) {
    let secret = keychain::get_server_secret(&server.id).unwrap_or(None);
    let inline_key = keychain::get_inline_key(&server.id).unwrap_or(None);
    test_server_ssh_with_creds(server, trust_new_host, secret, inline_key).await
}

pub async fn test_server_ssh_with_creds(
    server: &Server,
    trust_new_host: bool,
    secret_override: Option<String>,
    inline_key_override: Option<String>,
) -> (SshTestResponse, Option<(String, String)>) {
    match connect_ssh_with_creds(server, trust_new_host, secret_override, inline_key_override).await {
        Ok((session, new_tofu)) => {
            let arch = exec_capture(&session, "uname -m")
                .await
                .unwrap_or_else(|_| "unknown".to_string());
            let _ = session
                .disconnect(Disconnect::ByApplication, "test complete", "en")
                .await;
            let fp = new_tofu
                .as_ref()
                .map(|(f, _)| f.clone())
                .or_else(|| server.host_key_fingerprint.clone());
            let alg = new_tofu
                .as_ref()
                .map(|(_, a)| a.clone())
                .or_else(|| server.host_key_algorithm.clone());
            (
                SshTestResponse {
                    status: "ok".into(),
                    fingerprint: fp,
                    algorithm: alg,
                    expected_fingerprint: None,
                    remote_arch: Some(arch.clone()),
                    failed_stage: None,
                    error_code: None,
                    message: format!("Connected successfully (arch: {})", arch),
                },
                new_tofu,
            )
        }
        Err(resp) => (resp, None),
    }
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path)
        .map_err(|e| format!("Failed to read probe binary {}: {}", path.display(), e))?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    Ok(hex::encode(hasher.finalize()))
}

pub async fn ensure_remote_probe(
    session: &Handle<TofuHandler>,
    probes_dir: &Path,
) -> Result<String, String> {
    let arch_raw = exec_capture(session, "uname -m").await?;
    let probe_filename = match arch_raw.as_str() {
        "x86_64" | "amd64" => "sni-probe-linux-amd64",
        "aarch64" | "arm64" => "sni-probe-linux-arm64",
        other => {
            return Err(format!(
                "Unsupported remote Linux architecture '{}' (supported: x86_64, aarch64)",
                other
            ))
        }
    };

    let local_path = probes_dir.join(probe_filename);
    if !local_path.exists() {
        return Err(format!(
            "Bundled probe binary not found at {}. Run probe/scripts/build-probes.sh.",
            local_path.display()
        ));
    }

    let expected_sha = sha256_file(&local_path)?;
    let remote_dir = exec_capture(session, "mkdir -p ~/.sni-hunter && cd ~/.sni-hunter && pwd").await?;
    let remote_bin = format!("{}/sni-probe", remote_dir.trim());

    let remote_sha_out = exec_capture(
        session,
        &format!("sha256sum '{}' 2>/dev/null | awk '{{print $1}}'", remote_bin),
    )
    .await
    .unwrap_or_default();

    if remote_sha_out.trim() == expected_sha {
        return Ok(remote_bin);
    }

    // Upload via SFTP
    let bytes = std::fs::read(&local_path)
        .map_err(|e| format!("Failed to read local probe: {}", e))?;

    let channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Failed to open SFTP channel: {}", e))?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("Failed to request SFTP subsystem: {}", e))?;

    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("Failed to initialize SFTP session: {}", e))?;

    let tmp_remote = format!("{}.tmp", remote_bin);
    let mut remote_file = sftp
        .create(&tmp_remote)
        .await
        .map_err(|e| format!("SFTP create failed ({}): {}", tmp_remote, e))?;
    remote_file
        .write_all(&bytes)
        .await
        .map_err(|e| format!("SFTP write failed: {}", e))?;
    remote_file
        .shutdown()
        .await
        .map_err(|e| format!("SFTP flush failed: {}", e))?;
    let _ = sftp.close().await;

    exec_capture(
        session,
        &format!("mv '{}' '{}' && chmod +x '{}'", tmp_remote, remote_bin, remote_bin),
    )
    .await?;

    // Verify checksum after upload
    let verified_sha = exec_capture(
        session,
        &format!("sha256sum '{}' | awk '{{print $1}}'", remote_bin),
    )
    .await?;
    if verified_sha.trim() != expected_sha {
        return Err(format!(
            "Uploaded probe SHA-256 mismatch (expected {}, got {})",
            expected_sha, verified_sha
        ));
    }

    Ok(remote_bin)
}

pub async fn cleanup_remote_probe(session: &Handle<TofuHandler>, remote_bin: &str) {
    let _ = exec_capture(session, &format!("rm -f '{}'", remote_bin)).await;
}

pub async fn run_remote_probe_stream<F>(
    session: &Handle<TofuHandler>,
    remote_bin: &str,
    subcommand: &str,
    stdin_json: &str,
    cancel: &AtomicBool,
    mut on_line: F,
) -> Result<(), String>
where
    F: FnMut(String),
{
    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Failed to open SSH exec channel: {}", e))?;
    channel
        .exec(true, format!("'{}' {}", remote_bin, subcommand))
        .await
        .map_err(|e| format!("Failed to launch remote probe: {}", e))?;

    channel
        .data(stdin_json.as_bytes())
        .await
        .map_err(|e| format!("Failed to write job JSON to probe stdin: {}", e))?;
    channel
        .eof()
        .await
        .map_err(|e| format!("Failed to close probe stdin: {}", e))?;

    let mut buffer = String::new();
    let mut exit_code = None;
    loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = channel.signal(russh::Sig::TERM).await;
            let _ = channel.close().await;
            return Ok(());
        }
        let msg = tokio::select! {
            msg = channel.wait() => match msg {
                Some(msg) => msg,
                None => break,
            },
            _ = tokio::time::sleep(Duration::from_millis(250)) => continue,
        };
        match msg {
            ChannelMsg::Data { data } => {
                buffer.push_str(&String::from_utf8_lossy(&data));
                while let Some(pos) = buffer.find('\n') {
                    let line = buffer[..pos].trim().to_string();
                    buffer.drain(..=pos);
                    if !line.is_empty() {
                        on_line(line);
                    }
                }
            }
            ChannelMsg::ExtendedData { data, .. } => {
                let stderr_text = String::from_utf8_lossy(&data).trim().to_string();
                if !stderr_text.is_empty() {
                    on_line(
                        serde_json::json!({"type": "error", "message": stderr_text}).to_string(),
                    );
                }
            }
            ChannelMsg::ExitStatus { exit_status } => exit_code = Some(exit_status),
            _ => {}
        }
    }
    if !buffer.trim().is_empty() {
        on_line(buffer.trim().to_string());
    }
    if cancel.load(Ordering::SeqCst) {
        return Ok(());
    }
    match exit_code {
        Some(0) => Ok(()),
        Some(code) => Err(format!("The probe on the server stopped with code {}", code)),
        None => Err("The connection to the server was lost during the scan".into()),
    }
}

pub struct ForeignResponderHandle {
    pub port: u16,
    stop_tx: Option<tokio::sync::oneshot::Sender<()>>,
}

impl ForeignResponderHandle {
    pub fn stop(mut self) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
    }
}

pub async fn start_foreign_responder(
    server: &Server,
    probes_dir: &Path,
    keep_remote_agent: bool,
) -> Result<ForeignResponderHandle, String> {
    let (session, _) = connect_ssh(server, false)
        .await
        .map_err(|e| e.message)?;
    let remote_bin = ensure_remote_probe(&session, probes_dir).await?;

    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Failed to open foreign responder channel: {}", e))?;
    channel
        .exec(
            true,
            format!("'{}' responder --port {}", remote_bin, server.reality_port),
        )
        .await
        .map_err(|e| format!("Failed to start foreign responder: {}", e))?;

    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel::<Result<u16, String>>();
    let (stop_tx, mut stop_rx) = tokio::sync::oneshot::channel::<()>();

    tauri::async_runtime::spawn(async move {
        let mut ready_tx = Some(ready_tx);
        let mut buf = String::new();
        loop {
            tokio::select! {
                _ = &mut stop_rx => {
                    let _ = channel.eof().await;
                    let _ = channel.close().await;
                    break;
                }
                msg = channel.wait() => {
                    match msg {
                        Some(ChannelMsg::Data { data }) => {
                            buf.push_str(&String::from_utf8_lossy(&data));
                            while let Some(pos) = buf.find('\n') {
                                let line = buf[..pos].trim().to_string();
                                buf.drain(..=pos);
                                if let Ok(ev) = crate::parser::parse_probe_line(&line) {
                                    if ev.event_type == "responder_ready" {
                                        if let Some(tx) = ready_tx.take() {
                                            let _ = tx.send(Ok(ev.port.unwrap_or(443)));
                                        }
                                    } else if ev.event_type == "error" {
                                        if let Some(tx) = ready_tx.take() {
                                            let _ = tx.send(Err(ev.message.unwrap_or_else(|| "Responder failed".into())));
                                        }
                                    }
                                }
                            }
                        }
                        None => {
                            if let Some(tx) = ready_tx.take() {
                                let _ = tx.send(Err("Foreign responder exited unexpectedly (is port already in use?)".into()));
                            }
                            break;
                        }
                        _ => {}
                    }
                }
            }
        }
        if !keep_remote_agent {
            cleanup_remote_probe(&session, &remote_bin).await;
        }
        let _ = session
            .disconnect(Disconnect::ByApplication, "responder stopped", "en")
            .await;
    });

    let port = tokio::time::timeout(Duration::from_secs(12), ready_rx)
        .await
        .map_err(|_| "Timed out waiting for foreign responder to bind".to_string())?
        .map_err(|_| "Foreign responder channel closed".to_string())??;

    Ok(ForeignResponderHandle {
        port,
        stop_tx: Some(stop_tx),
    })
}

#[cfg(test)]
mod live_ssh_tests {
    use super::*;

    fn mk_srv(host: &str, port: u16, user: &str, auth: &str, key_path: Option<String>) -> Server {
        Server {
            id: "test-srv".into(),
            name: "test".into(),
            role: "iran".into(),
            host: host.into(),
            port,
            username: user.into(),
            auth_type: auth.into(),
            key_path,
            has_secret: false,
            host_key_fingerprint: None,
            host_key_algorithm: None,
            reality_mode: "temp_responder".into(),
            reality_port: 443,
            asn: None,
            org: None,
            country: None,
            last_connected_at: None,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[tokio::test]
    #[ignore]
    async fn test_real_ssh_matrix() {
        let port: u16 = std::env::var("JAFAR_TEST_SSH_PORT")
            .unwrap()
            .parse()
            .unwrap();
        let user = std::env::var("JAFAR_TEST_SSH_USER").unwrap();
        let good_pass = std::env::var("JAFAR_TEST_SSH_PASS").unwrap();
        let good_key = std::env::var("JAFAR_TEST_SSH_GOOD_KEY").unwrap();
        let bad_key = std::env::var("JAFAR_TEST_SSH_BAD_KEY").unwrap();
        let enc_key = std::env::var("JAFAR_TEST_SSH_ENC_KEY").unwrap();
        let enc_pass = std::env::var("JAFAR_TEST_SSH_ENC_PASS").unwrap();

        // 1. Closed port
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", 59999, &user, "password", None), true, Some(good_pass.clone()), None).await;
        println!("CASE closed_port => status={} code={:?} msg={}", r.status, r.error_code, r.message);
        assert_eq!(r.error_code.as_deref(), Some("port_closed"));

        // 2. Unreachable IP (non-routable blackhole 10.255.255.1)
        let (r, _) = test_server_ssh_with_creds(&mk_srv("10.255.255.1", 22, &user, "password", None), true, Some(good_pass.clone()), None).await;
        println!("CASE unreachable_ip => status={} code={:?} msg={}", r.status, r.error_code, r.message);
        assert!(matches!(r.error_code.as_deref(), Some("host_timeout") | Some("host_unreachable") | Some("ssh_handshake_failed")));

        // 3. First connect TOFU challenge (real server host key)
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "password", None), false, Some(good_pass.clone()), None).await;
        println!("CASE tofu_challenge => status={} fp={:?} alg={:?}", r.status, r.fingerprint, r.algorithm);
        assert_eq!(r.status, "tofu_challenge");
        assert!(r.fingerprint.as_deref().unwrap_or("").starts_with("SHA256:"));

        // 4. Wrong password
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "password", None), true, Some("definitely-wrong-pass".into()), None).await;
        println!("CASE wrong_password => status={} code={:?} msg={}", r.status, r.error_code, r.message);
        assert_eq!(r.error_code.as_deref(), Some("wrong_password"));

        // 5. Right password
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "password", None), true, Some(good_pass.clone()), None).await;
        println!("CASE right_password => status={} arch={:?} msg={}", r.status, r.remote_arch, r.message);
        assert_eq!(r.status, "ok");

        // 6. Wrong key
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "key", Some(bad_key)), true, None, None).await;
        println!("CASE wrong_key => status={} code={:?} msg={}", r.status, r.error_code, r.message);
        assert_eq!(r.error_code.as_deref(), Some("key_rejected"));

        // 7. Right key
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "key", Some(good_key.clone())), true, None, None).await;
        println!("CASE right_key => status={} arch={:?} msg={}", r.status, r.remote_arch, r.message);
        assert_eq!(r.status, "ok");

        // 8a. Encrypted key without passphrase
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "key", Some(enc_key.clone())), true, None, None).await;
        println!("CASE enc_key_no_pass => status={} code={:?} msg={}", r.status, r.error_code, r.message);
        assert_eq!(r.error_code.as_deref(), Some("key_needs_passphrase"));

        // 8b. Encrypted key with wrong passphrase
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "key", Some(enc_key.clone())), true, Some("wrong-pp".into()), None).await;
        println!("CASE enc_key_wrong_pass => status={} code={:?} msg={}", r.status, r.error_code, r.message);
        assert_eq!(r.error_code.as_deref(), Some("wrong_passphrase"));

        // 8c. Encrypted key with right passphrase
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "key", Some(enc_key)), true, Some(enc_pass), None).await;
        println!("CASE enc_key_right_pass => status={} arch={:?} msg={}", r.status, r.remote_arch, r.message);
        assert_eq!(r.status, "ok");

        // 9. Public key (.pub) selected
        let pub_path = format!("{}.pub", good_key);
        let (r, _) = test_server_ssh_with_creds(&mk_srv("127.0.0.1", port, &user, "key", Some(pub_path)), true, None, None).await;
        println!("CASE public_key_selected => status={} code={:?} msg={}", r.status, r.error_code, r.message);
        assert_eq!(r.error_code.as_deref(), Some("public_key_selected"));
    }

    /// Needs a real SSH server: JAFAR_TEST_SSH_PORT, _USER, _GOOD_KEY and
    /// JAFAR_TEST_SCRIPT (a shell script that runs its first argument).
    #[tokio::test]
    #[ignore]
    async fn remote_probe_stream() {
        let env = |k: &str| std::env::var(k).unwrap();
        let port = env("JAFAR_TEST_SSH_PORT").parse().unwrap();
        let srv = mk_srv("127.0.0.1", port, &env("JAFAR_TEST_SSH_USER"), "key", Some(env("JAFAR_TEST_SSH_GOOD_KEY")));
        let (session, _) = connect_ssh_with_creds(&srv, true, None, None).await.map_err(|e| e.message).unwrap();
        let bin = env("JAFAR_TEST_SCRIPT");
        let cancel = AtomicBool::new(false);

        let mut lines = vec![];
        let r = run_remote_probe_stream(&session, &bin, "ok", "{\"a\":1}", &cancel, |l| lines.push(l)).await;
        assert_eq!((r, lines), (Ok(()), vec!["{\"a\":1}".to_string(), "last".to_string()]));

        let r = run_remote_probe_stream(&session, &bin, "fail", "", &cancel, |_| {}).await;
        println!("fail => {r:?}");
        assert!(r.is_err());

        for mode in ["quiet", "busy"] {
            cancel.store(false, Ordering::SeqCst);
            let started = std::time::Instant::now();
            let (r, _) = tokio::join!(
                run_remote_probe_stream(&session, &bin, mode, "", &cancel, |_| {}),
                async {
                    tokio::time::sleep(Duration::from_millis(700)).await;
                    cancel.store(true, Ordering::SeqCst);
                }
            );
            assert_eq!(r, Ok(()));
            assert!(started.elapsed() < Duration::from_secs(3), "{mode}: {:?}", started.elapsed());
        }
    }
}
