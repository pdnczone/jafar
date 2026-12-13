# Project: "Jafar" (جعفر) — find the best SNIs for VLESS REALITY

## Goal
Build a cross-platform desktop app (Windows + macOS first, Linux later) that connects to a
user-owned VPS in Iran over SSH, runs SNI tests FROM that server (and from the user's own
PC), and recommends the best SNI/dest candidates for an Xray VLESS REALITY inbound.
Later the same core also ships as an NX Panel addon. The UI must look like a precise,
professional tool, not a generic AI-generated dashboard.

Name: "Jafar" (EN) / "جعفر" (FA). NX addon slug: "jafar". App identifier: com.jafar.app.
Logo: the attached `jafar-icon.svg` (coke-bottle glasses; the concentric lens rings are
also the signal motif) and `jafar-wordmark.svg`.

---

## Tech stack
- Desktop shell: Tauri 2 (Rust), native installers (.msi/.exe, .dmg; .AppImage later)
- Frontend: React + TypeScript + Vite + TailwindCSS + shadcn/ui (heavily customized, see
  Design) + Framer Motion + Recharts + i18next
- Shared core: Go module `core/` (probe engine + scoring + JSONL protocol). Used by the
  remote probe binary, the local test mode, and the future NX addon. Single source of truth.
- Remote probe: Go, `CGO_ENABLED=0` static binaries for linux/amd64 and linux/arm64,
  embedded as Tauri resources
- SSH/SFTP: pure-Rust `russh` + `russh-sftp` (no libssh2/OpenSSL). Key auth (Ed25519/RSA/
  ECDSA, with passphrase) and password auth
- Credentials: `keyring` crate (macOS Keychain / Windows Credential Manager / Linux Secret
  Service). Secrets never touch SQLite or disk
- Local DB: SQLite via `rusqlite` (bundled) with versioned migrations
- Fonts bundled locally (works without Google Fonts): Geist, Geist Mono, Vazirmatn

## Architecture
1. Desktop app → SSH into the Iran server → detect arch (`uname -m`) → compare SHA-256 of
   `~/.jafar/jafar-probe` → upload via SFTP only if missing/outdated → run it with a JSON job
   on stdin → it streams JSON-lines (`progress`, `result`, `discover`, `error`, `done`) on
   stdout → Rust parses and forwards to the UI as Tauri events. Option to remove the probe
   after each scan or keep it.
2. Optional foreign server (where REALITY runs), also over SSH, for the responder and for
   foreign-side checks.
3. Local mode: the desktop app runs the same core (bundled sidecar binary for the host
   OS: windows/amd64, darwin/arm64, darwin/amd64) from the user's own PC.
4. The frontend talks to a data-layer interface (`TauriTransport` now, `HttpTransport` for
   the addon later), so pages don't depend on Tauri directly.

## SSH security
- Host key verification, TOFU: show the fingerprint on first connect, store it, and block
  with a clear warning if it changes (with an explicit "trust new key" action).
- Never log secrets. Timeouts and keepalive on every connection.

---

## Tests per SNI (concurrent, configurable workers/timeouts/attempts)
- DNS: system resolver + configurable DoH; resolved IPs; ASN/org/country per IP
- TCP connect to :443: min/avg/jitter over N attempts
- TLS handshake with that SNI: TLS 1.3, X25519, ALPN h2, valid cert whose SAN matches,
  issuer, expiry, OCSP stapling
- HTTP: status code, no redirect to a different domain
- Reachability classification: ok / RST / timeout / throttled
- **REALITY path test (core feature):** from the Iran server (and in local mode, from the
  user's PC), send a ClientHello with the candidate SNI to the FOREIGN server IP and check
  that the connection survives over several attempts, plus a short throughput sample.
  - Must use uTLS (`refraction-networking/utls`) with a Chrome fingerprint, NOT Go's
    crypto/tls, because real REALITY clients use fp=chrome and the DPI must see the same
    ClientHello.
  - Foreign-side responder: the probe on the foreign VPS starts a temporary listener on a
    configurable port (443 if free, otherwise another port) that completes the handshake
    and streams data, so throttling can be measured. Also support the mode where Xray is
    already listening on 443 (survival only). Clean up the listener afterwards.
- Stability: scheduled re-scans; track success rate over time.

## ASN / GeoIP / CDN
Bundle an offline IP-to-ASN database (iptoasn.com or DB-IP Lite) with an update action.
Online APIs only as optional fallback, since many are filtered from Iran. Flag CDN-fronted
domains (Cloudflare, Akamai, Fastly, etc.).

## Scoring (in Go `core/scoring`, with unit tests)
- Hard requirements (else disqualified): TLS 1.3 + X25519 + h2 + valid cert + reachable
- Weighted score: REALITY-path success rate (Iran VPS and local, shown separately),
  latency/jitter, same/near ASN or country as the foreign server, not CDN-fronted, no
  redirects, history stability. Weights editable in Settings.
- Output: "Top 10" with a one-line reason each, and a ready-to-copy Xray `realitySettings`
  snippet (`dest`, `serverNames`) for the chosen SNI.

## SNI library
- Seed with a curated list of commonly used REALITY targets, each tagged (category,
  provider, ASN, notes, source). Do NOT invent domains; include only ones you're sure exist.
- Add/import/export (TXT/CSV/JSON), bulk paste, tags, favorites, blacklist.
- Discover mode: runs on the FOREIGN VPS, scans the foreign server's /24 (or a given CIDR)
  for hosts serving TLS 1.3 + h2 and harvests their certificate domains as candidates.
  Rate-limited, with a clear warning about scanning.

---

## Design: "Signal Lab" — no generic AI look
Quality bar: Linear, Vercel dashboard, Raycast, a good oscilloscope UI. Don't copy any of
them.

### Never use
- Glassmorphism, blur, frosted cards
- Purple/blue/pink gradients, gradient text, glowing shadows, neon effects
- Grids of big rounded "stat cards" with an icon and one number
- Emoji icons, decorative illustrations, mesh/blob backgrounds
- Bouncy or decorative animation, staggered fade-in on everything
- Default, uncustomized shadcn look
- Marketing copy ("Unlock", "Seamless", "Supercharge")

### Tokens (CSS variables + Tailwind config; no hard-coded values in components)
- Dark: bg #0B0C0E, surface #111317, raised #181B20, border #22262D, text #ECECEA,
  muted #8B9099
- Light: bg #FAFAF9, surface #FFFFFF, raised #F2F2F0, border #E5E5E2, text #111317,
  muted #6B7078
- One accent only: signal green #3DDC97
- Status (meaning only): ok #3DDC97, warn #E8B04B, fail #E5484D, neutral #8B9099
- Type: Geist (UI), Geist Mono (numbers, IPs, domains, latency, JSON), Vazirmatn (FA).
  Tabular numerals. Sizes 12/13/14/16/20/28; mostly 13–14
- 4px spacing grid. Radius 6px controls, 8px panels. Depth from 1px borders, not shadows
- Icons: Lucide 16px, 1.5 stroke
- Motion: 120–180ms ease-out, state changes only; respect prefers-reduced-motion

### Signature element: "signal strip"
A thin row of small vertical ticks per SNI, one per attempt (green = survived, red = reset,
gray = timeout), filling live during a scan. Used in results, detail panel and history.

### Logo use
- Sidebar header: wordmark; collapsed sidebar: glasses only
- App icons generated with `npx tauri icon jafar-icon.svg`
- Convert wordmark text to paths
- Subtle delight: during a scan the pupils slowly look left/right; when a scan finishes
  with good results the lens rings pulse once. Off under reduced motion.

### Layout
- Narrow collapsible left sidebar (mirrored in RTL); top bar with current server + status
  dot, Scan button, command palette (Ctrl/⌘+K)
- Dashboard: no stat-card grid. A "Recommended now" section with the top 3 SNIs (score,
  signal strip, latency, "Copy Xray config"), then a compact server list and last scan
- Results: dense table (36px rows), sticky header, sortable, filter chips, inline signal
  strip + latency sparkline, keyboard nav (j/k, Enter). Row opens a right-side detail panel
  (not a modal): pass/fail checklist, cert info, Iran-VPS vs local results side by side,
  realitySettings JSON in a mono code block
- Scan: live table filling in real time, not spinners on cards
- Every screen: designed empty state, skeletons matching the final layout, clear inline
  errors
- Screens: Onboarding (add Iran/foreign server, test SSH, confirm host key), Dashboard,
  Scan, Results, Library, Discover, History, Settings

### Copy & i18n
Short, technical, honest ("3 of 120 SNIs passed all checks"). Full EN (LTR) + FA (RTL),
natural Persian, not machine-translated.

---

## Project structure
```
jafar/
├── core/            # Go: probe engine, utls REALITY test, responder, discover, scoring, JSONL
├── probe/           # Go: remote/local CLI entrypoint using core/
├── addon/           # Go: future NX addon server (M6), embeds the web build of src/
├── src/             # React frontend (pages, components, i18n, transport interface)
├── src-tauri/       # Rust: SSH/SFTP, keychain, SQLite, scheduler, IPC, event streaming
├── assets/brand/    # jafar-icon.svg, jafar-wordmark.svg
└── .github/workflows/release.yml
```

## Milestones (each one runnable)
- M1: Tauri + React skeleton, design tokens + component set, Dark/Light, EN/FA + RTL,
  navigation shell, SQLite + migrations + seed library, keychain wrapper, branding
- M2: SSH (TOFU host keys) + probe build pipeline (amd64/arm64 + SHA-256) + upload +
  live JSONL streaming of DNS/TCP/TLS checks into the Scan and Results screens
- M3: Full test suite + REALITY path test (utls, foreign responder, local mode) + scoring +
  Top 10 + Xray snippet + detail panel
- M4: Scheduled re-scans, History comparison, stability trends, offline ASN DB updates
- M5: Discover mode, import/export, i18n polish, GitHub Actions installers; document code
  signing/notarization (may ship unsigned first)
- M6: NX Panel addon (`addon/`): see below

## M6: NX Panel addon (keep the structure ready from M1, build later)
Spec: https://addons.nx-panel.org/developers and github.com/nx-panel/addon-kit (SPEC.md).
- Standalone Go server, installed by the panel (over SSH) on the Iran server; runs scans
  locally there, own SQLite, serves the same React UI over HTTP(S) (can take its cert from
  the panel)
- Uses addon-kit; `nx-addon.json` at repo root and at `/.well-known/nx-addon.json`
  (identical), slug `jafar`, paths `/nx/setup`, `/nx/events`, `/health`, `ui`
- Scopes (each with a reason): `nodes:read` (foreign node IPs as REALITY-path targets),
  `templates:read` / `pool:read` (current REALITY inbounds and SNIs). Optional later:
  write access to apply an SNI to an inbound (confirm the exact scope in the OpenAPI spec)
- Events: `node.connected` / `node.disconnected` to auto-scan new nodes
- Release: `install.sh` (`--method script|docker`), `deploy/compose.yml`, linux-amd64/arm64
  archives, `SHA256SUMS`, image; manifest signed with Ed25519 via
  `go run github.com/nx-panel/addon-kit/cmd/nx-addon sign`
- Discover mode isn't possible from inside the addon (no node command access); keep it
  desktop-only or as a second addon instance on the foreign server

## Quality
- Unit tests: Go scoring, JSONL protocol, classification logic; Rust parser and SSH deploy
  logic (mocked)
- README with build steps for Windows and macOS
- No secrets in logs, repo, or SQLite

## Process
1. Write a short plan + design spec (tokens, type scale, component list) and wait for my OK.
2. Build M1, then redesign-quality check: show screenshots of Results + detail panel in
   dark, light, and RTL before rolling the design out to all screens.
3. Continue milestone by milestone; each one must build and run.
