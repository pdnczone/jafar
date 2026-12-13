use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use russh::client::{self, Config, Handle, Handler};
use russh::keys::key::PrivateKeyWithHashAlg;
use russh::keys::{load_secret_key, HashAlg, PublicKey};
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
    pub message: String,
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

    let addr = format!("{}:{}", server.host, server.port);
    let connect_res = tokio::time::timeout(
        Duration::from_secs(15),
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
                            message: "WARNING: SSH host key has CHANGED! Possible MITM attack or server reinstall.".into(),
                        });
                    }
                    TofuOutcome::Matched => {}
                }
            }
            return Err(SshTestResponse {
                status: "error".into(),
                fingerprint: None,
                algorithm: None,
                expected_fingerprint: None,
                remote_arch: None,
                message: format!("SSH connection failed: {}", e),
            });
        }
        Err(_) => {
            return Err(SshTestResponse {
                status: "error".into(),
                fingerprint: None,
                algorithm: None,
                expected_fingerprint: None,
                remote_arch: None,
                message: format!("SSH connection timed out to {}:{}", server.host, server.port),
            });
        }
    };

    let new_tofu = match outcome.lock().unwrap().clone() {
        Some(TofuOutcome::NewKey {
            fingerprint,
            algorithm,
        }) => Some((fingerprint, algorithm)),
        _ => None,
    };

    // Authenticate
    let secret = keychain::get_server_secret(&server.id).unwrap_or(None);
    let auth_ok = if server.auth_type == "key" {
        let key_path = server
            .key_path
            .as_deref()
            .unwrap_or("~/.ssh/id_ed25519");
        let resolved = expand_tilde(key_path);
        let key_pair = load_secret_key(&resolved, secret.as_deref()).map_err(|e| SshTestResponse {
            status: "error".into(),
            fingerprint: new_tofu.as_ref().map(|(f, _)| f.clone()),
            algorithm: new_tofu.as_ref().map(|(_, a)| a.clone()),
            expected_fingerprint: None,
            remote_arch: None,
            message: format!("Failed to load SSH key {}: {}", resolved.display(), e),
        })?;
        let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(key_pair), None).map_err(|e| {
            SshTestResponse {
                status: "error".into(),
                fingerprint: None,
                algorithm: None,
                expected_fingerprint: None,
                remote_arch: None,
                message: format!("SSH key hash algorithm error: {}", e),
            }
        })?;
        session
            .authenticate_publickey(&server.username, key_with_alg)
            .await
            .map_err(|e| SshTestResponse {
                status: "error".into(),
                fingerprint: None,
                algorithm: None,
                expected_fingerprint: None,
                remote_arch: None,
                message: format!("SSH key authentication error: {}", e),
            })?
    } else {
        let pwd = secret.unwrap_or_default();
        session
            .authenticate_password(&server.username, pwd)
            .await
            .map_err(|e| SshTestResponse {
                status: "error".into(),
                fingerprint: None,
                algorithm: None,
                expected_fingerprint: None,
                remote_arch: None,
                message: format!("SSH password authentication error: {}", e),
            })?
    };

    if !auth_ok {
        return Err(SshTestResponse {
            status: "error".into(),
            fingerprint: None,
            algorithm: None,
            expected_fingerprint: None,
            remote_arch: None,
            message: "SSH authentication rejected by server. Check username, key, or password.".into(),
        });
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
    match connect_ssh(server, trust_new_host).await {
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
    while let Some(msg) = channel.wait().await {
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
            ChannelMsg::ExitStatus { .. } => {}
            _ => {}
        }
    }
    if !buffer.trim().is_empty() {
        on_line(buffer.trim().to_string());
    }
    Ok(())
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
