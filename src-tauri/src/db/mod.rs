pub mod seed;

use std::path::Path;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::keychain;
use crate::models::{
    AppSettings, DashboardSummary, DomainStabilityPoint, ScanResult, ScanRun, Server, ServerInput,
    SniInput, SniRecord,
};

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create database directory: {}", e))?;
        }
        let conn = Connection::open(path)
            .map_err(|e| format!("Failed to open SQLite database: {}", e))?;
        let db = Self { conn };
        db.init()?;
        db.close_interrupted_scans()?;
        Ok(db)
    }

    /// A scan lives inside the app, so one still marked as running at startup
    /// was cut off when the app closed.
    fn close_interrupted_scans(&self) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE scans SET status = 'failed', finished_at = ?1,
                        error_message = 'The app was closed during this scan'
                 WHERE status = 'running'",
                params![Utc::now().to_rfc3339()],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Failed to open in-memory SQLite database: {}", e))?;
        let db = Self { conn };
        db.init()?;
        Ok(db)
    }

    fn init(&self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "
                PRAGMA journal_mode = WAL;
                PRAGMA foreign_keys = ON;

                CREATE TABLE IF NOT EXISTS servers (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('iran', 'foreign')),
                    host TEXT NOT NULL,
                    port INTEGER NOT NULL DEFAULT 22,
                    username TEXT NOT NULL,
                    auth_type TEXT NOT NULL CHECK(auth_type IN ('key', 'password')),
                    key_path TEXT,
                    host_key_fingerprint TEXT,
                    host_key_algorithm TEXT,
                    reality_mode TEXT NOT NULL DEFAULT 'temp_responder' CHECK(reality_mode IN ('temp_responder', 'existing_xray')),
                    reality_port INTEGER NOT NULL DEFAULT 443,
                    asn INTEGER,
                    org TEXT,
                    country TEXT,
                    last_connected_at TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS snis (
                    id TEXT PRIMARY KEY,
                    domain TEXT NOT NULL UNIQUE,
                    category TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    asn INTEGER,
                    notes TEXT NOT NULL DEFAULT '',
                    source TEXT NOT NULL DEFAULT 'curated',
                    tags TEXT NOT NULL DEFAULT '[]',
                    is_favorite INTEGER NOT NULL DEFAULT 0,
                    is_blacklisted INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_snis_domain ON snis(domain);
                CREATE INDEX IF NOT EXISTS idx_snis_category ON snis(category);

                CREATE TABLE IF NOT EXISTS scans (
                    id TEXT PRIMARY KEY,
                    iran_server_id TEXT REFERENCES servers(id) ON DELETE SET NULL,
                    foreign_server_id TEXT REFERENCES servers(id) ON DELETE SET NULL,
                    include_local INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL CHECK(status IN ('pending', 'running', 'completed', 'failed', 'cancelled')),
                    total_targets INTEGER NOT NULL DEFAULT 0,
                    completed_targets INTEGER NOT NULL DEFAULT 0,
                    config_json TEXT NOT NULL DEFAULT '{}',
                    error_message TEXT,
                    started_at TEXT NOT NULL,
                    finished_at TEXT
                );

                CREATE TABLE IF NOT EXISTS scan_results (
                    id TEXT PRIMARY KEY,
                    scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
                    sni_id TEXT REFERENCES snis(id) ON DELETE SET NULL,
                    domain TEXT NOT NULL,
                    vantage TEXT NOT NULL DEFAULT 'iran_vps' CHECK(vantage IN ('iran_vps', 'local', 'foreign_vps')),
                    eligible INTEGER NOT NULL DEFAULT 0,
                    disqualify_reason TEXT,
                    score REAL NOT NULL DEFAULT 0,
                    recommendation_reason TEXT,
                    resolved_ips TEXT NOT NULL DEFAULT '[]',
                    asn INTEGER,
                    asn_org TEXT,
                    country TEXT,
                    is_cdn INTEGER NOT NULL DEFAULT 0,
                    tcp_min_ms REAL,
                    tcp_avg_ms REAL,
                    tcp_jitter_ms REAL,
                    tls_version TEXT,
                    tls_key_exchange TEXT,
                    tls_alpn TEXT,
                    cert_valid INTEGER NOT NULL DEFAULT 0,
                    cert_san_match INTEGER NOT NULL DEFAULT 0,
                    cert_issuer TEXT,
                    cert_expiry TEXT,
                    ocsp_stapling INTEGER NOT NULL DEFAULT 0,
                    http_status INTEGER,
                    http_redirect_cross_domain INTEGER NOT NULL DEFAULT 0,
                    dpi_status TEXT,
                    reality_success_rate REAL,
                    reality_avg_ms REAL,
                    reality_throughput_kbps REAL,
                    raw_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_scan_results_scan_id ON scan_results(scan_id);
                CREATE INDEX IF NOT EXISTS idx_scan_results_domain ON scan_results(domain);

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                ",
            )
            .map_err(|e| format!("Failed to initialize database schema: {}", e))?;

        self.seed_curated_snis()?;
        Ok(())
    }

    fn seed_curated_snis(&self) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        let mut stmt = self
            .conn
            .prepare(
                "INSERT OR IGNORE INTO snis
                 (id, domain, category, provider, asn, notes, source, tags, is_favorite, is_blacklisted, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'curated', ?7, 0, 0, ?8, ?8)",
            )
            .map_err(|e| format!("Failed to prepare seed statement: {}", e))?;

        for item in seed::CURATED_SNIS {
            let tags_json = serde_json::to_string(item.tags).unwrap_or_else(|_| "[]".to_string());
            let id = Uuid::new_v4().to_string();
            stmt.execute(params![
                id,
                item.domain,
                item.category,
                item.provider,
                item.asn,
                item.notes,
                tags_json,
                now
            ])
            .map_err(|e| format!("Failed to seed SNI {}: {}", item.domain, e))?;
        }

        // Also seed the verified 500+ domain database (Foreign + Iranian)
        let bundled = include_str!("../../resources/sni-db.json");
        let _ = self.upsert_sni_db_json(bundled);
        Ok(())
    }

    pub fn upsert_sni_db_json(&self, raw_json: &str) -> Result<usize, String> {
        #[derive(serde::Deserialize)]
        struct SniDbFile {
            entries: Vec<SniDbEntry>,
        }
        #[derive(serde::Deserialize)]
        struct SniDbEntry {
            domain: String,
            category: String,
            provider: Option<String>,
            country: Option<String>,
            asn: Option<u32>,
            #[serde(default)]
            tags: Vec<String>,
            source: Option<String>,
            issuer: Option<String>,
        }

        let parsed: SniDbFile =
            serde_json::from_str(raw_json).map_err(|e| format!("Invalid sni-db.json: {}", e))?;
        let now = Utc::now().to_rfc3339();
        let mut stmt = self
            .conn
            .prepare(
                "INSERT OR IGNORE INTO snis
                 (id, domain, category, provider, asn, notes, source, tags, is_favorite, is_blacklisted, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 0, ?9, ?9)",
            )
            .map_err(|e| format!("Failed to prepare sni-db insert: {}", e))?;

        let mut inserted = 0usize;
        for entry in parsed.entries {
            let mut tags = entry.tags;
            if let Some(ref c) = entry.country {
                let tag = if c == "IR" { "iran" } else { "foreign" };
                if !tags.iter().any(|t| t == tag) {
                    tags.push(tag.to_string());
                }
            }
            let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
            let notes = if tags.iter().any(|t| t == "iran-only") {
                "Iranian domain that does not answer from abroad. Only a scan from Iran shows whether it works, and a foreign server cannot use it as its REALITY dest."
                    .to_string()
            } else if entry.country.as_deref() == Some("IR") {
                "Iranian domain (TLS 1.3 + X25519 + h2 verified). Useful for Iran-relay tunnels; for direct setups REALITY dest is dialed from abroad so foreign domains usually score higher."
                    .to_string()
            } else if let Some(ref iss) = entry.issuer {
                format!("Verified TLS 1.3 + X25519 + h2 (CA: {})", iss)
            } else {
                "Verified TLS 1.3 + X25519 + h2".to_string()
            };
            let id = Uuid::new_v4().to_string();
            let changed = stmt
                .execute(params![
                    id,
                    entry.domain,
                    entry.category,
                    entry.provider,
                    entry.asn,
                    notes,
                    entry.source.unwrap_or_else(|| "sni-db".to_string()),
                    tags_json,
                    now
                ])
                .unwrap_or(0);
            inserted += changed;
        }
        Ok(inserted)
    }

    // --- Servers ---

    pub fn list_servers(&self) -> Result<Vec<Server>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, name, role, host, port, username, auth_type, key_path,
                        host_key_fingerprint, host_key_algorithm, reality_mode, reality_port,
                        asn, org, country, last_connected_at, created_at, updated_at
                 FROM servers ORDER BY role ASC, created_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                let id: String = row.get(0)?;
                Ok(Server {
                    has_secret: keychain::has_server_secret(&id),
                    id,
                    name: row.get(1)?,
                    role: row.get(2)?,
                    host: row.get(3)?,
                    port: row.get(4)?,
                    username: row.get(5)?,
                    auth_type: row.get(6)?,
                    key_path: row.get(7)?,
                    host_key_fingerprint: row.get(8)?,
                    host_key_algorithm: row.get(9)?,
                    reality_mode: row.get(10)?,
                    reality_port: row.get(11)?,
                    asn: row.get(12)?,
                    org: row.get(13)?,
                    country: row.get(14)?,
                    last_connected_at: row.get(15)?,
                    created_at: row.get(16)?,
                    updated_at: row.get(17)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut servers = Vec::new();
        for s in rows {
            servers.push(s.map_err(|e| e.to_string())?);
        }
        Ok(servers)
    }

    pub fn save_server(&self, input: ServerInput) -> Result<Server, String> {
        let role = input.role.trim().to_lowercase();
        if role != "iran" && role != "foreign" {
            return Err("Server role must be 'iran' or 'foreign'".to_string());
        }
        let auth_type = input.auth_type.trim().to_lowercase();
        if auth_type != "key" && auth_type != "password" {
            return Err("Auth type must be 'key' or 'password'".to_string());
        }
        if input.host.trim().is_empty() || input.username.trim().is_empty() {
            return Err("Host and username are required".to_string());
        }

        let reality_mode = input
            .reality_mode
            .unwrap_or_else(|| "temp_responder".to_string());
        let reality_port = input.reality_port.unwrap_or(443);
        let now = Utc::now().to_rfc3339();
        let id = input
            .id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        let exists: bool = self
            .conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM servers WHERE id = ?1)",
                params![id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;

        if exists {
            self.conn
                .execute(
                    "UPDATE servers
                     SET name = ?2, role = ?3, host = ?4, port = ?5, username = ?6,
                         auth_type = ?7, key_path = ?8, reality_mode = ?9, reality_port = ?10,
                         updated_at = ?11
                     WHERE id = ?1",
                    params![
                        id,
                        input.name.trim(),
                        role,
                        input.host.trim(),
                        input.port,
                        input.username.trim(),
                        auth_type,
                        input.key_path.filter(|s| !s.trim().is_empty()),
                        reality_mode,
                        reality_port,
                        now
                    ],
                )
                .map_err(|e| e.to_string())?;
        } else {
            self.conn
                .execute(
                    "INSERT INTO servers
                     (id, name, role, host, port, username, auth_type, key_path,
                      reality_mode, reality_port, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
                    params![
                        id,
                        input.name.trim(),
                        role,
                        input.host.trim(),
                        input.port,
                        input.username.trim(),
                        auth_type,
                        input.key_path.filter(|s| !s.trim().is_empty()),
                        reality_mode,
                        reality_port,
                        now
                    ],
                )
                .map_err(|e| e.to_string())?;
        }

        if let Some(secret) = input.secret {
            if !secret.is_empty() {
                keychain::set_server_secret(&id, &secret)?;
            }
        }

        self.list_servers()?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| "Saved server not found".to_string())
    }

    pub fn delete_server(&self, id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM servers WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        let _ = keychain::delete_server_secret(id);
        Ok(())
    }

    pub fn update_server_connection_meta(
        &self,
        id: &str,
        fingerprint: Option<&str>,
        algorithm: Option<&str>,
        asn: Option<u32>,
        org: Option<&str>,
        country: Option<&str>,
    ) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE servers
                 SET host_key_fingerprint = COALESCE(?2, host_key_fingerprint),
                     host_key_algorithm = COALESCE(?3, host_key_algorithm),
                     asn = COALESCE(?4, asn),
                     org = COALESCE(?5, org),
                     country = COALESCE(?6, country),
                     last_connected_at = ?7,
                     updated_at = ?7
                 WHERE id = ?1",
                params![id, fingerprint, algorithm, asn, org, country, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn reset_server_tofu(&self, id: &str) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE servers
                 SET host_key_fingerprint = NULL, host_key_algorithm = NULL, updated_at = ?2
                 WHERE id = ?1",
                params![id, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // --- SNIs ---

    pub fn list_snis(&self) -> Result<Vec<SniRecord>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, domain, category, provider, asn, notes, source, tags,
                        is_favorite, is_blacklisted, created_at, updated_at
                 FROM snis
                 ORDER BY is_favorite DESC, is_blacklisted ASC, domain ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                let tags_str: String = row.get(7)?;
                let tags: Vec<String> = serde_json::from_str(&tags_str).unwrap_or_default();
                Ok(SniRecord {
                    id: row.get(0)?,
                    domain: row.get(1)?,
                    category: row.get(2)?,
                    provider: row.get(3)?,
                    asn: row.get(4)?,
                    notes: row.get(5)?,
                    source: row.get(6)?,
                    tags,
                    is_favorite: row.get::<_, i64>(8)? != 0,
                    is_blacklisted: row.get::<_, i64>(9)? != 0,
                    created_at: row.get(10)?,
                    updated_at: row.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| e.to_string())?);
        }
        Ok(list)
    }

    pub fn add_sni(&self, input: SniInput) -> Result<SniRecord, String> {
        let domain = input
            .domain
            .trim()
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .split('/')
            .next()
            .unwrap_or("")
            .trim()
            .to_lowercase();

        if domain.is_empty() || !domain.contains('.') {
            return Err("Please enter a valid domain name (e.g. www.microsoft.com)".to_string());
        }

        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let tags_json =
            serde_json::to_string(&input.tags.unwrap_or_default()).unwrap_or_else(|_| "[]".into());
        let source = input.source.unwrap_or_else(|| "user".to_string());
        let notes = input.notes.unwrap_or_default();

        self.conn
            .execute(
                "INSERT INTO snis
                 (id, domain, category, provider, asn, notes, source, tags, is_favorite, is_blacklisted, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 0, ?9, ?9)",
                params![
                    id,
                    domain,
                    input.category.trim(),
                    input.provider.trim(),
                    input.asn,
                    notes,
                    source,
                    tags_json,
                    now
                ],
            )
            .map_err(|e| {
                if e.to_string().contains("UNIQUE") {
                    format!("Domain '{}' already exists in the SNI library", domain)
                } else {
                    e.to_string()
                }
            })?;

        self.list_snis()?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| "Inserted SNI not found".to_string())
    }

    pub fn set_sni_flags(
        &self,
        id: &str,
        is_favorite: Option<bool>,
        is_blacklisted: Option<bool>,
    ) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        if let Some(fav) = is_favorite {
            self.conn
                .execute(
                    "UPDATE snis SET is_favorite = ?2, updated_at = ?3 WHERE id = ?1",
                    params![id, fav as i64, now],
                )
                .map_err(|e| e.to_string())?;
        }
        if let Some(bl) = is_blacklisted {
            self.conn
                .execute(
                    "UPDATE snis SET is_blacklisted = ?2, updated_at = ?3 WHERE id = ?1",
                    params![id, bl as i64, now],
                )
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn delete_sni(&self, id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM snis WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn update_sni_tags(&self, id: &str, tags: &[String]) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        let tags_json = serde_json::to_string(tags).unwrap_or_else(|_| "[]".into());
        self.conn
            .execute(
                "UPDATE snis SET tags = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, tags_json, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn bulk_import_snis(&self, items: Vec<SniInput>) -> Result<usize, String> {
        let now = Utc::now().to_rfc3339();
        let mut stmt = self
            .conn
            .prepare(
                "INSERT OR IGNORE INTO snis
                 (id, domain, category, provider, asn, notes, source, tags, is_favorite, is_blacklisted, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 0, ?9, ?9)",
            )
            .map_err(|e| e.to_string())?;

        let mut inserted = 0usize;
        for input in items {
            let domain = input
                .domain
                .trim()
                .trim_start_matches("https://")
                .trim_start_matches("http://")
                .split('/')
                .next()
                .unwrap_or("")
                .trim()
                .to_lowercase();
            if domain.is_empty() || !domain.contains('.') {
                continue;
            }
            let id = Uuid::new_v4().to_string();
            let tags_json = serde_json::to_string(&input.tags.unwrap_or_default())
                .unwrap_or_else(|_| "[]".into());
            let source = input.source.unwrap_or_else(|| "imported".to_string());
            let notes = input.notes.unwrap_or_default();
            let changed = stmt
                .execute(params![
                    id,
                    domain,
                    if input.category.trim().is_empty() { "imported" } else { input.category.trim() },
                    if input.provider.trim().is_empty() { "Imported" } else { input.provider.trim() },
                    input.asn,
                    notes,
                    source,
                    tags_json,
                    now
                ])
                .map_err(|e| e.to_string())?;
            inserted += changed;
        }
        Ok(inserted)
    }

    pub fn create_scan(
        &self,
        iran_server_id: Option<&str>,
        foreign_server_id: Option<&str>,
        include_local: bool,
        total_targets: i64,
        config_json: &str,
    ) -> Result<String, String> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "INSERT INTO scans
                 (id, iran_server_id, foreign_server_id, include_local, status, total_targets, completed_targets, config_json, started_at)
                 VALUES (?1, ?2, ?3, ?4, 'running', ?5, 0, ?6, ?7)",
                params![
                    id,
                    iran_server_id,
                    foreign_server_id,
                    include_local as i64,
                    total_targets,
                    config_json,
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(id)
    }

    pub fn update_scan_progress(&self, scan_id: &str, completed: i64) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE scans SET completed_targets = ?2 WHERE id = ?1",
                params![scan_id, completed],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn finish_scan(
        &self,
        scan_id: &str,
        status: &str,
        error_message: Option<&str>,
    ) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE scans SET status = ?2, error_message = ?3, finished_at = ?4 WHERE id = ?1",
                params![scan_id, status, error_message, now],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn insert_scan_result(&self, res: &ScanResult, raw_json: &str) -> Result<(), String> {
        let ips_json = serde_json::to_string(&res.resolved_ips).unwrap_or_else(|_| "[]".into());
        // The second pass of a scan re-tests its best domains; its result
        // replaces the first one.
        self.conn
            .execute(
                "DELETE FROM scan_results WHERE scan_id = ?1 AND domain = ?2 AND vantage = ?3",
                params![res.scan_id, res.domain, res.vantage],
            )
            .map_err(|e| e.to_string())?;
        self.conn
            .execute(
                "INSERT INTO scan_results
                 (id, scan_id, sni_id, domain, vantage, eligible, disqualify_reason, score,
                  recommendation_reason, resolved_ips, asn, asn_org, country, is_cdn,
                  tcp_min_ms, tcp_avg_ms, tcp_jitter_ms, tls_version, tls_key_exchange,
                  tls_alpn, cert_valid, cert_san_match, cert_issuer, cert_expiry,
                  ocsp_stapling, http_status, http_redirect_cross_domain, dpi_status,
                  reality_success_rate, reality_avg_ms, reality_throughput_kbps, raw_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                         ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27,
                         ?28, ?29, ?30, ?31, ?32, ?33)",
                params![
                    res.id,
                    res.scan_id,
                    res.sni_id,
                    res.domain,
                    res.vantage,
                    res.eligible as i64,
                    res.disqualify_reason,
                    res.score,
                    res.recommendation_reason,
                    ips_json,
                    res.asn,
                    res.asn_org,
                    res.country,
                    res.is_cdn as i64,
                    res.tcp_min_ms,
                    res.tcp_avg_ms,
                    res.tcp_jitter_ms,
                    res.tls_version,
                    res.tls_key_exchange,
                    res.tls_alpn,
                    res.cert_valid as i64,
                    res.cert_san_match as i64,
                    res.cert_issuer,
                    res.cert_expiry,
                    res.ocsp_stapling as i64,
                    res.http_status,
                    res.http_redirect_cross_domain as i64,
                    res.dpi_status,
                    res.reality_success_rate,
                    res.reality_avg_ms,
                    res.reality_throughput_kbps,
                    raw_json,
                    res.created_at
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_domain_historical_stability(&self, domain: &str) -> Option<f64> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT eligible FROM scan_results
                 WHERE domain = ?1 AND vantage = 'iran_vps'
                 ORDER BY created_at DESC LIMIT 10",
            )
            .ok()?;
        let rows: Vec<bool> = stmt
            .query_map(params![domain], |r| Ok(r.get::<_, i64>(0)? != 0))
            .ok()?
            .filter_map(|r| r.ok())
            .collect();
        if rows.is_empty() {
            return None;
        }
        let passed = rows.iter().filter(|&&b| b).count() as f64;
        Some((passed / rows.len() as f64) * 100.0)
    }

    pub fn get_domain_history(&self, domain: &str) -> Result<Vec<DomainStabilityPoint>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT r.scan_id, s.started_at, r.score, r.eligible, r.tcp_avg_ms, r.reality_success_rate
                 FROM scan_results r
                 JOIN scans s ON s.id = r.scan_id
                 WHERE r.domain = ?1
                   -- this PC's own results when no Iran server ever tested it
                   AND r.vantage = CASE WHEN EXISTS (
                         SELECT 1 FROM scan_results x
                         WHERE x.domain = ?1 AND x.vantage = 'iran_vps')
                       THEN 'iran_vps' ELSE 'local' END
                   -- older versions stored both passes of a scan
                   AND r.rowid = (SELECT MAX(d.rowid) FROM scan_results d
                                  WHERE d.scan_id = r.scan_id AND d.domain = r.domain
                                    AND d.vantage = r.vantage)
                 ORDER BY s.started_at DESC LIMIT 30",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![domain], |row| {
                Ok(DomainStabilityPoint {
                    scan_id: row.get(0)?,
                    started_at: row.get(1)?,
                    score: row.get(2)?,
                    eligible: row.get::<_, i64>(3)? != 0,
                    tcp_avg_ms: row.get(4)?,
                    reality_success_rate: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| e.to_string())?);
        }
        list.reverse(); // the latest 30, oldest first
        Ok(list)
    }

    // --- Scans & Results ---

    pub fn list_locally_blocked_domains(&self) -> Result<std::collections::HashSet<String>, String> {
        let mut stmt = self
            .conn
            .prepare(
                // A domain is locally blocked when its latest Iran-side result
                // (Iran VPS or local machine) failed with a reset, a timeout
                // or 0% REALITY success.
                "SELECT DISTINCT r.domain FROM scan_results r
                 WHERE r.vantage IN ('iran_vps', 'local')
                   AND r.eligible = 0
                   AND (r.dpi_status IN ('rst', 'timeout') OR r.reality_success_rate = 0.0)
                   AND r.created_at = (
                       SELECT MAX(r2.created_at) FROM scan_results r2
                       WHERE r2.domain = r.domain AND r2.vantage IN ('iran_vps', 'local')
                   )",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut set = std::collections::HashSet::new();
        for r in rows.flatten() {
            set.insert(r);
        }
        Ok(set)
    }

    pub fn list_scans(&self) -> Result<Vec<ScanRun>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, iran_server_id, foreign_server_id, include_local, status,
                        total_targets, completed_targets, config_json, error_message,
                        started_at, finished_at,
                        (SELECT COUNT(DISTINCT r.domain) FROM scan_results r
                         WHERE r.scan_id = scans.id AND r.eligible = 1
                           AND r.vantage = CASE WHEN EXISTS (
                                 SELECT 1 FROM scan_results x
                                 WHERE x.scan_id = scans.id AND x.vantage = 'iran_vps')
                               THEN 'iran_vps' ELSE 'local' END)
                 FROM scans ORDER BY started_at DESC LIMIT 50",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                Ok(ScanRun {
                    id: row.get(0)?,
                    iran_server_id: row.get(1)?,
                    foreign_server_id: row.get(2)?,
                    include_local: row.get::<_, i64>(3)? != 0,
                    status: row.get(4)?,
                    total_targets: row.get(5)?,
                    completed_targets: row.get(6)?,
                    config_json: row.get(7)?,
                    error_message: row.get(8)?,
                    started_at: row.get(9)?,
                    finished_at: row.get(10)?,
                    passed_targets: row.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| e.to_string())?);
        }
        Ok(list)
    }

    pub fn get_scan_results(&self, scan_id: &str) -> Result<Vec<ScanResult>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, scan_id, sni_id, domain, vantage, eligible, disqualify_reason,
                        score, recommendation_reason, resolved_ips, asn, asn_org, country,
                        is_cdn, tcp_min_ms, tcp_avg_ms, tcp_jitter_ms, tls_version,
                        tls_key_exchange, tls_alpn, cert_valid, cert_san_match, cert_issuer,
                        cert_expiry, ocsp_stapling, http_status, http_redirect_cross_domain,
                        dpi_status, reality_success_rate, reality_avg_ms, reality_throughput_kbps,
                        created_at
                 FROM scan_results r
                 WHERE scan_id = ?1
                   -- older versions stored both passes of a scan
                   AND r.rowid = (SELECT MAX(d.rowid) FROM scan_results d
                                  WHERE d.scan_id = r.scan_id AND d.domain = r.domain
                                    AND d.vantage = r.vantage)
                 ORDER BY eligible DESC, score DESC, domain ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![scan_id], |row| {
                let ips_str: String = row.get(9)?;
                let resolved_ips: Vec<String> = serde_json::from_str(&ips_str).unwrap_or_default();
                Ok(ScanResult {
                    id: row.get(0)?,
                    scan_id: row.get(1)?,
                    sni_id: row.get(2)?,
                    domain: row.get(3)?,
                    vantage: row.get(4)?,
                    eligible: row.get::<_, i64>(5)? != 0,
                    disqualify_reason: row.get(6)?,
                    score: row.get(7)?,
                    recommendation_reason: row.get(8)?,
                    resolved_ips,
                    asn: row.get(10)?,
                    asn_org: row.get(11)?,
                    country: row.get(12)?,
                    is_cdn: row.get::<_, i64>(13)? != 0,
                    tcp_min_ms: row.get(14)?,
                    tcp_avg_ms: row.get(15)?,
                    tcp_jitter_ms: row.get(16)?,
                    tls_version: row.get(17)?,
                    tls_key_exchange: row.get(18)?,
                    tls_alpn: row.get(19)?,
                    cert_valid: row.get::<_, i64>(20)? != 0,
                    cert_san_match: row.get::<_, i64>(21)? != 0,
                    cert_issuer: row.get(22)?,
                    cert_expiry: row.get(23)?,
                    ocsp_stapling: row.get::<_, i64>(24)? != 0,
                    http_status: row.get(25)?,
                    http_redirect_cross_domain: row.get::<_, i64>(26)? != 0,
                    dpi_status: row.get(27)?,
                    reality_success_rate: row.get(28)?,
                    reality_avg_ms: row.get(29)?,
                    reality_throughput_kbps: row.get(30)?,
                    created_at: row.get(31)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| e.to_string())?);
        }
        Ok(list)
    }

    // --- Settings ---

    pub fn get_settings(&self) -> Result<AppSettings, String> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'app_settings'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        match raw {
            Some(json) => serde_json::from_str(&json).map_err(|e| e.to_string()),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), String> {
        let json = serde_json::to_string(settings).map_err(|e| e.to_string())?;
        self.conn
            .execute(
                "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![json],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // --- Dashboard ---

    pub fn get_dashboard_summary(&self) -> Result<DashboardSummary, String> {
        let total_snis: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM snis", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        let favorite_snis: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM snis WHERE is_favorite = 1",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let blacklisted_snis: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM snis WHERE is_blacklisted = 1",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let total_scans: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM scans", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;

        let servers = self.list_servers()?;
        let iran_server = servers.iter().find(|s| s.role == "iran").cloned();
        let foreign_server = servers.iter().find(|s| s.role == "foreign").cloned();

        let scans = self.list_scans()?;
        let last_scan = scans.into_iter().next();
        let top_results = if let Some(ref scan) = last_scan {
            self.get_scan_results(&scan.id)?
                .into_iter()
                .filter(|r| r.eligible)
                .take(10)
                .collect()
        } else {
            Vec::new()
        };

        Ok(DashboardSummary {
            total_snis,
            favorite_snis,
            blacklisted_snis,
            total_scans,
            iran_server,
            foreign_server,
            last_scan,
            top_results,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn result_row(scan_id: &str, domain: &str, vantage: &str, eligible: bool, dpi: &str, at: &str) -> ScanResult {
        ScanResult {
            id: Uuid::new_v4().to_string(),
            scan_id: scan_id.into(),
            sni_id: None,
            domain: domain.into(),
            vantage: vantage.into(),
            eligible,
            disqualify_reason: None,
            score: 0.0,
            recommendation_reason: None,
            resolved_ips: vec![],
            asn: None,
            asn_org: None,
            country: None,
            is_cdn: false,
            tcp_min_ms: None,
            tcp_avg_ms: None,
            tcp_jitter_ms: None,
            tls_version: None,
            tls_key_exchange: None,
            tls_alpn: None,
            cert_valid: false,
            cert_san_match: false,
            cert_issuer: None,
            cert_expiry: None,
            ocsp_stapling: false,
            http_status: None,
            http_redirect_cross_domain: false,
            dpi_status: Some(dpi.into()),
            reality_success_rate: None,
            reality_avg_ms: None,
            reality_throughput_kbps: None,
            created_at: at.into(),
        }
    }

    #[test]
    fn locally_blocked_uses_latest_iran_side_result() {
        let db = Database::open_in_memory().expect("open db");
        let scan = db.create_scan(None, None, true, 4, "{}").expect("scan");
        let rows = [
            // blocked now
            result_row(&scan, "blocked.example", "local", false, "rst", "2026-01-02T00:00:00Z"),
            // was blocked, passed later
            result_row(&scan, "recovered.example", "iran_vps", false, "timeout", "2026-01-01T00:00:00Z"),
            result_row(&scan, "recovered.example", "iran_vps", true, "ok", "2026-01-02T00:00:00Z"),
            // passed, then blocked
            result_row(&scan, "newly.example", "iran_vps", true, "ok", "2026-01-01T00:00:00Z"),
            result_row(&scan, "newly.example", "iran_vps", false, "rst", "2026-01-02T00:00:00Z"),
            // a foreign-side failure is not a local block
            result_row(&scan, "foreign.example", "foreign_vps", false, "rst", "2026-01-02T00:00:00Z"),
        ];
        for r in &rows {
            db.insert_scan_result(r, "{}").expect("insert");
        }
        let blocked = db.list_locally_blocked_domains().expect("query runs");
        let mut got: Vec<_> = blocked.into_iter().collect();
        got.sort();
        assert_eq!(got, vec!["blocked.example".to_string(), "newly.example".to_string()]);
    }

    #[test]
    fn second_pass_replaces_first() {
        let db = Database::open_in_memory().expect("open db");
        let scan = db.create_scan(None, None, false, 1, "{}").expect("scan");
        let first = result_row(&scan, "x.example", "iran_vps", true, "ok", "2026-01-01T00:00:00Z");
        let second = result_row(&scan, "x.example", "iran_vps", false, "timeout", "2026-01-01T00:01:00Z");
        let local = result_row(&scan, "x.example", "local", true, "ok", "2026-01-01T00:02:00Z");
        for r in [&first, &second, &local] {
            db.insert_scan_result(r, "{}").expect("insert");
        }
        let check = || {
            let rows = db.get_scan_results(&scan).expect("results");
            assert_eq!(rows.len(), 2);
            assert!(rows.iter().any(|r| r.id == second.id) && rows.iter().any(|r| r.id == local.id));
            let hist = db.get_domain_history("x.example").expect("history");
            assert_eq!(hist.len(), 1);
            assert!(!hist[0].eligible);
            assert_eq!(db.list_scans().expect("scans")[0].passed_targets, 0);
        };
        check();
        // Rows written by an older version: both passes are in the table.
        db.conn
            .execute_batch(
                "CREATE TEMP TABLE t AS SELECT * FROM scan_results WHERE vantage = 'iran_vps';
                 UPDATE t SET id = 'old', eligible = 1;
                 INSERT INTO scan_results SELECT * FROM t;
                 UPDATE t SET id = 'new', eligible = 0;
                 INSERT INTO scan_results SELECT * FROM t;",
            )
            .expect("old rows");
        let rows = db.get_scan_results(&scan).expect("results");
        assert_eq!(rows.iter().filter(|r| r.vantage == "iran_vps").count(), 1);
        assert!(rows.iter().any(|r| r.id == "new"));
        assert_eq!(db.get_domain_history("x.example").expect("history").len(), 1);
    }

    #[test]
    fn local_only_scan_has_history_and_pass_count() {
        let db = Database::open_in_memory().expect("open db");
        let scan = db.create_scan(None, None, true, 1, "{}").expect("scan");
        db.insert_scan_result(&result_row(&scan, "x.example", "local", true, "ok", "2026-01-01T00:00:00Z"), "{}")
            .expect("insert");
        assert_eq!(db.get_domain_history("x.example").expect("history").len(), 1);
        assert_eq!(db.list_scans().expect("scans")[0].passed_targets, 1);
    }

    #[test]
    fn history_keeps_the_latest_scans() {
        let db = Database::open_in_memory().expect("open db");
        for i in 0..35 {
            let scan = db.create_scan(None, None, false, 1, "{}").expect("scan");
            db.conn
                .execute(
                    "UPDATE scans SET started_at = ?2 WHERE id = ?1",
                    params![scan, format!("2026-01-01T00:{:02}:00Z", i)],
                )
                .expect("date");
            db.insert_scan_result(&result_row(&scan, "x.example", "iran_vps", true, "ok", "2026-01-01T00:00:00Z"), "{}")
                .expect("insert");
        }
        let hist = db.get_domain_history("x.example").expect("history");
        assert_eq!(hist.len(), 30);
        assert_eq!(hist[0].started_at, "2026-01-01T00:05:00Z");
        assert_eq!(hist[29].started_at, "2026-01-01T00:34:00Z");
    }

    #[test]
    fn interrupted_scan_is_closed_on_start() {
        let path = std::env::temp_dir().join(format!("jafar-test-{}.db", Uuid::new_v4()));
        let scan = {
            let db = Database::open(&path).expect("open");
            db.create_scan(None, None, true, 1, "{}").expect("scan")
        };
        let run = Database::open(&path).expect("reopen").list_scans().expect("scans").remove(0);
        for ext in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{}", path.display(), ext));
        }
        assert_eq!((run.id, run.status.as_str()), (scan, "failed"));
        assert!(run.finished_at.is_some());
    }

    #[test]
    fn seeds_curated_snis_idempotently() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let first = db.list_snis().expect("list snis");
        assert!(first.len() >= 40, "expected >= 40 curated SNIs");
        assert!(first.iter().any(|s| s.domain == "www.microsoft.com"));
        assert!(first.iter().any(|s| s.domain == "www.apple.com"));
        assert!(first.iter().any(|s| s.domain == "www.samsung.com"));

        // Re-running seed should not duplicate
        db.seed_curated_snis().expect("re-seed");
        let second = db.list_snis().expect("list snis again");
        assert_eq!(first.len(), second.len());
    }

    #[test]
    fn add_toggle_delete_sni() {
        let db = Database::open_in_memory().expect("open db");
        let created = db
            .add_sni(SniInput {
                domain: "https://example.org/test".into(),
                category: "custom".into(),
                provider: "Example".into(),
                asn: Some(15133),
                notes: Some("test note".into()),
                source: Some("user".into()),
                tags: Some(vec!["custom".into()]),
            })
            .expect("add sni");
        assert_eq!(created.domain, "example.org");
        assert!(!created.is_favorite);

        db.set_sni_flags(&created.id, Some(true), Some(false))
            .expect("set flags");
        let updated = db
            .list_snis()
            .unwrap()
            .into_iter()
            .find(|s| s.id == created.id)
            .unwrap();
        assert!(updated.is_favorite);

        db.delete_sni(&created.id).expect("delete sni");
        assert!(db
            .list_snis()
            .unwrap()
            .into_iter()
            .all(|s| s.id != created.id));
    }

    #[test]
    fn settings_roundtrip() {
        let db = Database::open_in_memory().expect("open db");
        let mut settings = db.get_settings().expect("default settings");
        assert_eq!(settings.theme, "dark");
        settings.language = "fa".into();
        settings.workers = 24;
        db.save_settings(&settings).expect("save settings");

        let loaded = db.get_settings().expect("load settings");
        assert_eq!(loaded.language, "fa");
        assert_eq!(loaded.workers, 24);
    }
}
