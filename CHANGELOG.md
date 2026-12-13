# Changelog

All notable changes to Jafar are documented in this file.

## [1.0.0] — 2026-12-13

### Added
- **Desktop app (macOS arm64/x64, Windows x64, Linux x64)**:
  - Signal Lab interface (EN + FA, Dark + Light, responsive desktop & mobile).
  - Real SSH verification with TOFU host-key checking, native SSH key picker (`~/.ssh`), drag-and-drop, and inline OS keychain key storage.
  - 617-domain TLS 1.3 + X25519 + h2 checked SNI database (Foreign + Iranian), filtered against Iran-blocked and ad/tracker lists, with 2-pass scanning, local SNI-blocked deprioritization, and SHA-256 verified OTA list updates.
  - Results **Advanced** view with raw DNS/TLS/cert/HTTP/ASN/DPI/REALITY metrics, scoring breakdown, column picker, and JSON/CSV export.
  - Crash panic hook with on-launch report banner and per-target `sni-probe-local` architecture verification.
- **Full Hashem Panel Control (`v3.4.0+`)**:
  - Secure two-step pairing: leaf DER SHA-256 certificate pinning (plus optional WebPKI for Let's Encrypt), HMAC-SHA256 key-bound pairing codes, and Ed25519 per-request signing.
  - Dedicated **Hashem** section (Overview, Servers, Tunnels + 3-step wizard, Cluster, Customers, Health & repair, Sentinel, Panel settings, Terminal) with 100% route parity (179 routes), Viewer read-only enforcement, typed confirmations, and `via_app:<device>` audit trail.
- **Standalone Linux Server (`jafar-server` + `install.sh`)**:
  - One-line installer (`--port`, `--path`, `--user`, `--domain`, `--binary-file`, `--uninstall [--purge]`), non-root `jafar.service`, and `jafar` CLI.
  - Argon2id authentication, 5-attempt 15-minute lockout, forced password change on first login, optional TOTP 2FA, self-signed HTTPS or ACME Let's Encrypt.
- **NX Panel Addon (`addon/` on `addon-kit v0.6.0`)**:
  - Official `nx-addon.json` (`slug: "jafar"`, `api: 1`), `/.well-known/nx-addon.json`, claim-code registration, signed webhooks (`node.connected`, `tunnel.*`), GeoIP-primary Iran/Abroad topology classification, reverse/direct test direction, read-modify-write + `Idempotency-Key` SNI apply with diff preview and Undo, plus Docker Compose (`deploy/compose.yml`).

## [0.0.1] — 2026-12-12 (Pre-release, superseded)
- Broken pre-release: crashed on launch due to `tokio::spawn` inside Tauri `.setup()`. Use `v1.0.0`.
