# SNI Hunter

Cross-platform desktop app (macOS & Windows first, Linux supported) for discovering, testing, and ranking the best SNI / `dest` candidates for an Xray **VLESS REALITY** inbound.

## Architecture & Highlights
- **Desktop Shell & Backend (`src-tauri/`)**: Tauri 2 (Rust)
  - Pure-Rust SSH & SFTP (`russh` + `russh-sftp`) with **TOFU host-key verification** (displays SHA-256 fingerprint on first connect, stores it in SQLite, and warns loudly if it ever changes).
  - **OS Keychain** (`keyring`): SSH passwords and private-key passphrases are stored in macOS Keychain / Windows Credential Manager — never in plain text or SQLite.
  - **Offline ASN/GeoIP (`src-tauri/resources/asn/ip2asn-v4-u32.tsv.gz`)**: Bundled CC0 `iptoasn` IPv4 database loaded into memory for microsecond ASN/country/CDN detection, with optional API fallback.
  - **SQLite (`rusqlite`)**: Versioned schema for servers, curated + custom SNI library, scan runs, per-SNI results, and settings.
- **Scoring Engine (Single Shared Go Core — `probe/internal/scoring`)**: Hard REALITY disqualifiers (TLS 1.3 + X25519 + ALPN `h2` + valid cert + SAN match + reachable), configurable 6-factor weighted scoring, and Top 10 one-line reasons live in Go so both the Tauri desktop app and the upcoming NX Panel Addon share one source of truth.
- **Transport-Agnostic Frontend (`src/lib/client/`)**: All React screens talk to a `SniHunterClient` interface backed by Tauri IPC (`tauriClient`), HTTP REST + SSE (`httpClient` via `npm run build:web`), or in-memory browser preview (`previewClient`).
- **NX Panel Addon (`addon/`, Milestone M6)**: Reserved build target for a standalone Go server embedding the `dist-web/` React bundle, sharing `probe/internal/...`, using its own SQLite DB, and talking to NX Panel via API token + webhook.
  - **In-App Scheduler**: Background periodic re-scans (Off / 1h / 6h / 24h) while the app is open, building historical stability trends.
- **Remote & Local Probe Agent (`probe/`)**: Go (`CGO_ENABLED=0`) static binaries for `linux/amd64`, `linux/arm64`, and native host OS (`sni-probe-local`)
  - **uTLS Chrome Fingerprint (`refraction-networking/utls`)**: Uses `utls.HelloChrome_Auto` for the REALITY path test so DPI observes the exact same ClientHello as real REALITY clients (`fp=chrome`).
  - **Foreign Responder Modes**:
    1. `temp_responder`: Automatically starts a temporary TLS 1.3 responder on the Foreign VPS (default `:443` or custom port), generates an ephemeral cert matching the requested SNI, and streams 512 KB of test payload to measure throughput & DPI throttling — then auto-stops when the scan ends.
    2. `existing_xray`: Sends uTLS Chrome ClientHellos directly to an existing Xray REALITY inbound on `:443`.
  - **Local PC Mode**: Runs the native `sni-probe-local` binary directly from your home/mobile ISP in Iran and displays **Iran VPS vs Local PC** results side by side.
  - **Discover Mode**: Runs on the **Foreign VPS** with rate limiting to scan the foreign server's `/24` (or custom CIDR) for TLS 1.3 + `h2` neighbors and harvest their certificate SANs.
- **Frontend (`src/`)**: React + TypeScript + Vite + TailwindCSS + shadcn/ui + Framer Motion + Recharts + `i18next` (full **English LTR** & **Persian RTL** with offline-bundled **Vazirmatn** font, Dark & Light themes).

---

## Local Development & Build Steps

### Prerequisites
- **Node.js** 20+ & `npm`
- **Rust** (`rustup`, `cargo`, `rustc`)
- **Go** 1.24+

### 1. Build Go `sni-probe` binaries (linux/amd64, linux/arm64, and host local)
```bash
./probe/scripts/build-probes.sh
```

### 2. Install frontend dependencies & run in dev mode
```bash
npm install

# Run full Tauri desktop app (starts Vite + Rust backend)
npm run tauri dev

# Or run frontend-only browser preview on http://127.0.0.1:1420
npm run dev
```

### 3. Run all unit tests
```bash
# Go probe & uTLS responder loopback tests
cd probe && go test -v ./...

# Rust scoring, JSONL parser, offline ASN DB, and SQLite tests
cd src-tauri && cargo test

# Frontend TypeScript check & production build
npm run build
```

### 4. Build native desktop installers locally
```bash
npm run tauri build
```

---

## Code Signing & Notarization (macOS & Windows)

By default, `.github/workflows/release.yml` ships **unsigned** installers (`.dmg`, `.msi`, `.exe`, `.AppImage`) so anyone can build and test immediately.

- **Running unsigned builds**:
  - **macOS**: Right-click `SNI Hunter.app` → Open, or run `xattr -cr "/Applications/SNI Hunter.app"` if Gatekeeper blocks the unsigned binary.
  - **Windows**: Click **More info → Run anyway** on the SmartScreen prompt.
- **Enabling official signing in GitHub Actions**:
  - **macOS (Apple Developer ID + Notarization)**: Add `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` (app-specific password), and `APPLE_TEAM_ID` to GitHub Repository Secrets, then uncomment the macOS signing env block in `.github/workflows/release.yml`.
  - **Windows (Authenticode)**: Obtain an EV/OV code signing certificate (or Azure Trusted Signing), configure `tauri.conf.json` `bundle.windows.certificateThumbprint` / `signCommand`, and add the signing secret to GitHub Actions.
