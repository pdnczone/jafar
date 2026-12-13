# Changelog

All notable changes to Jafar are documented in this file.

## [1.1.0] — 2026-12-14

### Fixed
- **Linux web panel now works.** The panel's `/api/v1` backend was missing, so the installed server could not list SNIs, add servers or scan. `jafar-server` now has the full API (servers with SSH/TOFU verification, SNI library, scans with live progress, history, discover, settings, SNI list update), behind the panel login.
- Web panel assets load under the random base path (`/<path>/`) instead of failing with a blank page.
- The desktop app no longer crashes when Hashem returns its fleet in the new format.
- A scan run only from this machine (no Iran server) now shows its results instead of "No SNIs passed", and reopens on them.
- "Locally blocked" SNIs are detected again: the query used a column that does not exist, so it never matched.
- The scan status line no longer sticks on "Preparing scan…".
- Library → Discover uses the foreign server you pick.
- Turning on 2FA no longer replaces a working 2FA secret before the new code is confirmed; changing the password signs out other sessions.

- **NX Panel addon is no longer open to anyone.** It ignored its own `path` and `admin_password` install options, so anyone who could reach its port could open the panel and call `/api/nx/apply` to change SNIs on your NX tunnels. It now serves everything under the secret path and requires the admin sign-in (generated password is printed once to the log when none is given); only `/health` answers at the root.
- The NX addon now serves the same scanner API as the Linux server, so its panel works; its Docker image ships the probes, SNI list and ASN table.

### Changed
- Settings → Security (password, 2FA, sign out) appears only in the web panel and talks to the real server; the demo code and sessions are gone.
- Settings → Scanning has a real auto-scan interval (Off / 1h / 6h / 24h) in place of a day picker that did nothing; the unused Density switch is gone.
- About shows the real version and "Check for updates" asks GitHub.
- Server bundles now include the probes for amd64 and arm64, the SNI list and the offline ASN table.
- Removed unused pages, demo fallbacks and leftover design/agent files from the repository.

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
