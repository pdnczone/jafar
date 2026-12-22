# Changelog

All notable changes to Jafar are documented in this file.

## [1.2.0] — 2026-12-22

### Added
- **New Hashem page, in the desktop app and the Linux web panel.** Sign in with your Hashem user name and password (two-factor codes work). It lists the REALITY tunnels and servers, changes a tunnel's SNI on both ends, restores the old one if the tunnel does not come back up, and undoes a change later. A server from Hashem can be added to Jafar for scanning.
- **NX Panel page.** Lists the nodes, REALITY tunnel profiles and REALITY inbounds of your NX panel, changes an SNI after a preview and a confirmation, and undoes it. Undo survives a restart.
- `install.sh` installs, updates and removes the NX addon with the arguments NX Panel gives it, as a systemd service or a Docker stack.
- 223 more Iranian sites in the SNI list (293 in all). Sites that only answer inside Iran are marked `iran-only`.
- A large scan now sends the best 50 foreign and the best 50 Iranian sites to the tunnel test, not only the first 50.

### Changed
- The standalone Linux panel's service is now `jafar-panel.service`. Newer Hashem releases delete a service named `jafar.service`, which stopped Jafar on the same server. Updating moves it over and keeps the data.
- Connecting Hashem no longer replaces your own servers in Jafar.

### Fixed
- Jafar works with Hashem releases that no longer include the Jafar addon.
- The add-server window shows its labels instead of internal names like `dialog.hostLabel`.
- Changing an SNI in NX used addresses and fields that NX does not have, so it never worked.
- A scan whose tunnel test could not start no longer marks every site as blocked, and a lost server connection is reported.
- Cancelling a scan stops it at once.
- Results show real history instead of made-up ranks and charts. A server that never connected is no longer shown as ready.
- Updating the Linux server restarts it, and the installer prints the right username and address.

### Removed
- Pairing with a code and the old Hashem pages, most of whose buttons sent requests Hashem does not have.
- The "install agent" command for NX nodes: there is no agent.
- The `templates:read` scope, which was never used. The addon now needs NX Panel 0.3.0 or later.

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
