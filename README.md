<p align="center">
  <img src="assets/brand/jafar-wordmark.svg" alt="Jafar — Sees Every SNI" width="420" />
</p>

<p align="center">
  <strong>Find the best SNI for your VLESS REALITY setup — tested live from your own servers inside Iran, through the filter, to your servers abroad.</strong>
</p>

<p align="center">
  <a href="https://github.com/pdnczone/jafar/releases"><img src="https://img.shields.io/github/v/release/pdnczone/jafar?include_prereleases&style=flat-square&color=3DDC97&labelColor=111317" alt="Release" /></a>
  <a href="https://github.com/pdnczone/jafar/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/pdnczone/jafar/release.yml?style=flat-square&label=build&labelColor=111317" alt="Build Status" /></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-181B20?style=flat-square&labelColor=111317" alt="Platforms" />
  <img src="https://img.shields.io/badge/i18n-English%20%7C%20%D9%81%D8%A7%D8%B1%D8%B3%DB%8C-181B20?style=flat-square&labelColor=111317" alt="Languages" />
</p>

---

## What is Jafar?

Jafar finds the best SNI / `dest` candidates for **Xray VLESS REALITY**. Instead of guessing from stale lists on the internet, Jafar tests hundreds of domains from your own Iran servers (and your local PC side by side), across the filter wall, to your foreign servers — showing which ones pass cleanly, which get reset, and which are throttled. Then you copy the winner into your config with one click.

<div dir="rtl" align="right">

### جعفر چیست؟

جعفر بهترین SNI را برای کانفیگ **VLESS REALITY** پیدا می‌کند. صدها دامنه را از سرورهای خودت داخل ایران (و هم‌زمان از اینترنت سیستم خودت)، از پشت فیلتر، تا سرورهای خارجت تست می‌کند و نشان می‌دهد کدام رد می‌شود، کدام ریست می‌خورد و کدام کند است. بعد بهترینش را با یک کلیک در کانفیگت کپی می‌کنی.

</div>

---

## Highlights

- **Zero-Thinking Flow**: Visual network map (`Your PC` & `Iran servers` → `Filter wall` → `Foreign servers` → `SNI site`) with live packet flow, clear **A / B / C / F** grades, and one-click copy (`SNI`, `realitySettings`, `serverNames + dest`, or full VLESS REALITY inbound JSON).
- **Multi-Server & Per-Pair Matrix**: Test any number of Iran and foreign servers together; inspect per-pair pass/fail dot matrices and Iran VPS vs Local PC results side by side.
- **Real uTLS Chrome Fingerprint**: Uses `refraction-networking/utls` (`HelloChrome_Auto`) so DPI sees the exact same ClientHello as real REALITY clients (`fp=chrome`).
- **Temporary Responder & Existing Xray Modes**: Automatically spins up a short-lived TLS 1.3 responder on a free port on your foreign server (measuring throughput & DPI throttling) and tears it down when done — or probes your existing Xray REALITY inbound directly.
- **Security First**: Pure-Rust SSH/SFTP (`russh`) with **TOFU host-key verification** (SHA-256 fingerprint + loud warning if a host key ever changes), OS Keychain secret storage, and offline CC0 `iptoasn` GeoIP/ASN database.
- **Panel Ecosystem**:
  - **Hashem Panel Addon**: Automatic fleet & tunnel mirroring (central + standalone Peer Link), Ed25519 single sign-on, SSH-free node-channel probes with CPU/Autopilot guards, and confirmed Xray Reality SNI apply with foreign-side pre-check and 45-second automatic rollback.
  - **NX Panel Mode**: Automatic Iran/Abroad topology classification (`core/nxclassify`) with reverse/direct tunnel awareness.
- **Bilingual & Accessible**: Full **English (LTR)** and **Persian / فارسی (RTL)** with bundled Geist & Vazirmatn fonts, Dark & Light themes (WCAG AA contrast), and responsive desktop/mobile layouts.

---

## Download & Test (`v0.0.1`)

Grab the latest pre-release installer for your platform from the [Releases page](https://github.com/pdnczone/jafar/releases):

| Platform | Artifact | Notes |
| --- | --- | --- |
| **macOS (Apple Silicon / Intel)** | `.dmg` | Unsigned pre-release — see **macOS Quarantine Fix** below |
| **Windows (x64)** | `.msi` / `.exe` | Unsigned pre-release: click **More info → Run anyway** |
| **Linux (x64)** | `.AppImage` / `.deb` | `chmod +x Jafar_*.AppImage && ./Jafar_*.AppImage` |

### macOS Quarantine Fix (Unsigned Pre-Release)

Until Apple Developer signing & notarization are enabled, macOS Gatekeeper may show *"Jafar is damaged and can't be opened"* after dragging `Jafar.app` to `/Applications`. Run once in Terminal:

```bash
xattr -dr com.apple.quarantine /Applications/Jafar.app
```

<div dir="rtl" align="right">

**رفع خطای macOS (نسخهٔ پیش‌انتشار بدون امضای اپل):** اگر بعد از انتقال `Jafar.app` به پوشه `Applications` پیام *«Jafar is damaged and can't be opened»* دیدید، یک بار دستور بالا را در Terminal اجرا کنید.

</div>

---

## Architecture

```text
├── src/            React + TypeScript + Vite + Tailwind CSS + Framer Motion (EN/FA, Dark/Light)
├── src-tauri/      Tauri 2 (Rust) desktop shell, russh/TOFU, Keychain, SQLite, offline ASN DB
├── probe/          Go static probe & ephemeral REALITY responder (linux/amd64, linux/arm64, host)
├── core/           Shared Go packages: Hashem fleet/SSE/SSO mirror & NX topology classifier
└── assets/brand/   Official Jafar SVG icon & wordmark
```

---

## Local Development

### Prerequisites
- **Node.js** 20+ & `npm`
- **Go** 1.24+
- **Rust** (`rustup`, `cargo`) — required for Tauri desktop builds

### Quick Start
```bash
# 1. Build Go probe binaries
./probe/scripts/build-probes.sh

# 2. Install frontend dependencies
npm install

# 3. Run in browser preview (http://127.0.0.1:1420)
npm run dev

# Or run the full Tauri desktop app
npm run tauri dev
```

### Tests & Production Build
```bash
# Go core & probe tests
(cd core && go test -race -v ./...)
(cd probe && go test -v ./...)

# Rust backend tests
(cd src-tauri && cargo test)

# Frontend typecheck & production bundle
npm run build
```

---

<p align="center">
  <img src="assets/brand/jafar-icon.svg" alt="Jafar" width="22" valign="middle" /> &nbsp;<strong>DNC made this</strong>
</p>
