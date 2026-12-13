# Jafar for Linux: desktop build + headless server mode with web panel

Two notes first:
- The logo files in `assets/brand/` were replaced with the real ones (`jafar-icon.svg`,
  `jafar-wordmark.svg`). Your temporary versions are in `assets/brand/_old-neon/`; don't use
  them. Regenerate all app icons from the new file (`npx tauri icon assets/brand/jafar-icon.svg`).
- The plan below adds Linux. Fit it into the existing milestones; don't restart the project.

## 1. Linux desktop
Add Linux to the Tauri build: `.AppImage` and `.deb` (x86_64; arm64 if feasible), built in
GitHub Actions next to the macOS and Windows installers. Keyring uses Secret Service.

## 2. Linux server mode: `jafar-server`
For headless Linux servers (no desktop). The user installs Jafar directly on the Iran
server with one command, then opens a web panel in their browser with a URL, username and
password, and does everything there that the desktop app does.

### Binary
- One Go binary `jafar-server` (linux/amd64, linux/arm64, static, `CGO_ENABLED=0`), built
  from `core/` and serving the same React frontend (web build, `HttpTransport`) embedded
  with `go:embed`. No Node, no Docker required.
- Scans run locally on the server it's installed on (this replaces SSH to the Iran server).
- This is the same codebase as the future NX addon (M6): one server binary, with the addon
  part (claim code, `/nx/setup`, webhook) behind a mode flag. Design it that way now.

### One-line install
```
bash <(curl -fsSL https://raw.githubusercontent.com/<owner>/jafar/main/install.sh)
```
The script must:
1. Check root, OS (Debian/Ubuntu/RHEL-family/Alpine) and arch.
2. Download the release binary + `SHA256SUMS`, verify the checksum.
3. Install to `/opt/jafar/jafar-server`, data in `/var/opt/jafar/` (SQLite, certs, ASN DB),
   config in `/opt/jafar/config.json`.
4. Generate: a random high port (e.g. 20000–60000, checking it's free), a random URL base
   path (e.g. `/k7f3q9x2/`), a username, and a strong random password.
5. Create and start a systemd service `jafar` (OpenRC on Alpine), restart on failure.
6. Open the port in ufw/firewalld if active (ask first).
7. Print at the end, clearly:
   ```
   Jafar is running.
   URL:      https://<server-ip>:<port>/<base-path>/
   Username: <user>
   Password: <password>   (shown once, change it after first login)
   ```
- Options: `--port`, `--path`, `--user`, `--version`, `--binary-file FILE` (offline install,
  because GitHub can be slow or filtered from Iran), `--domain example.com` (Let's Encrypt),
  `--uninstall [--purge]`. Running it again updates in place and keeps data and settings.

### CLI on the server
`jafar status`, `jafar url` (prints URL again), `jafar reset-password`, `jafar set port|path|
user`, `jafar update`, `jafar logs`, `jafar version`, `jafar uninstall`.

### Web panel security (it's exposed to the internet, treat it seriously)
- HTTPS by default: self-signed cert generated at install (show its fingerprint in the
  install output), or Let's Encrypt when `--domain` is given. Plain HTTP only on localhost.
- Password hashed with argon2id (or bcrypt). Secure, HttpOnly, SameSite=Strict session
  cookies; CSRF protection on all state-changing requests.
- Login rate limiting and temporary lockout after 5 failed attempts per IP.
- Random base path: any other path returns a plain 404 (doesn't reveal it's Jafar).
- Force password change on first login. Optional TOTP 2FA in Settings.
- No secrets in logs. Audit log of logins and setting changes.

### Foreign server in server mode
Server mode still needs the foreign VPS for the REALITY path test (responder) and for
Discover. Two options, support both:
- SSH from the Jafar server to the foreign server (same TOFU host key flow as desktop; the
  private key or password is stored encrypted at rest with a key from
  `/var/opt/jafar/secret.key`, file mode 0600).
- Or install `jafar-server --mode responder` on the foreign server; pair it with the main
  server using a one-time pairing token shown in the panel.

### UI differences in the web build
- Same Signal Lab design and all screens.
- Onboarding: no "add Iran server" step (it's local); start with "add foreign server".
- Login page with the wordmark, nothing else on it.
- Settings: account, password, 2FA, port/path (with a warning that the URL will change),
  TLS certificate, sessions list with "log out other sessions".
- Local-PC mode isn't available in the web build (the browser can't run probes); hide it
  and explain why in one line.

## Milestones
Insert after M5:
- **M5.5a:** Linux desktop builds (.AppImage, .deb) in CI.
- **M5.5b:** `jafar-server` binary + web build of the frontend + auth + install.sh + CLI +
  systemd. Test install, update and uninstall on a clean Ubuntu 24.04 and Debian 12 VM.
- **M6:** NX addon reuses `jafar-server` in addon mode.

## Process
Write a short plan for this (files to add, how desktop and web builds share the frontend,
the auth design) and wait for my OK before building.
