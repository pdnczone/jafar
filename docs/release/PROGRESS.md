# Jafar v1.0.0 & Hashem v3.4.0 — Release Progress

Started: 2026-12-13
Updated: 2026-12-13 15:54

## Phase Checklist
- [x] **Phase 1: Known problems (Round 8C)**
  - [x] 1.1 Hashem pairing real certificate pinning (DER SHA-256, 2-step TOFU, HMAC key-binding, HTTPS-for-apps button, WebPKI option, cert-changed state, Rust + Go tests)
  - [x] 1.2 SNI database filtering (`scripts/iran-blocked.txt`, `scripts/ad-trackers.txt`, Peter Lowe tracker list; 8812 checked, 285 Iran-blocked + 986 ad-tracker dropped, 617 kept [547 GLOBAL + 70 IR], local SNI-blocked deprioritization)
  - [x] 1.3 `install.sh` + standalone `jafar-server` v1.0.0 (Argon2id, 5-attempt lockout, forced first-login password change, optional TOTP, self-signed/ACME HTTPS, CLI `jafar`, non-root `jafar.service`, Hashem SSO preserved; E2E verified on Ubuntu 24.04)
  - [x] 1.4 Smaller fixes (1.0.0 everywhere, Results Advanced ASN/Org truncation + overlay panel, Hashem Jafar card hide Install until pinned, Connect Hashem dialog placeholder & path, Iranian SNI grade note)
- [x] **Phase 2: Full Hashem control from Jafar (Round 9)**
  - [x] Plan written to `docs/release/HASHEM_CONTROL_PLAN.md`
  - [x] `tools/gen_docs.py` route manifest JSON (`179` routes) + Jafar typed client + parity test (`148` mapped, `31` excluded with reasons)
  - [x] Hashem backend on `feat/jafar-control` (Ed25519 paired-app auth in `requireAuth`/`requireCSRF`, Viewer 403 read-only, `via_app:<device>` audit, SSE revoke close, license code untouched)
  - [x] Jafar **Hashem** section (Overview, Servers, Tunnels + 3-step wizard, Cluster, Customers, Health & repair, Sentinel, Panel settings, Terminal)
- [x] **Phase 3: NX Panel addon**
  - [x] `addon/` Go program on `github.com/nx-panel/addon-kit v0.6.0` reusing `core/nxclassify` + `dist-web/`
  - [x] `nx-addon.json` (`slug: "jafar"`, `version: "1.0.0"`, `api: 1`) validated by `nx-addon check` (`ok: jafar 1.0.0 (api 1)`)
  - [x] RMW + `Idempotency-Key` + diff + Undo apply, `deploy/compose.yml`, `deploy/Dockerfile`, live E2E verified in `panellab`
- [x] **Phase 4: Release readiness**
  - [x] Jafar 1.0.0 everywhere, `CHANGELOG.md`, `README.md`, `.github/workflows/release.yml` (desktop + server + Hashem bundles + NX addon + Docker + SHA256SUMS)
  - [x] Hashem v3.4.0 release prep (`CHANGELOG.md`, `nx-addon.json`, `panel/nx-addon.json`, `docs/JAFAR.md`, regenerated `docs/API.md`, `docs/ERROR_CODES.md`, `docs/api_manifest.json`)
- [x] **Phase 5: Automated tests**
  - [x] Jafar: Go `core` (`-race`), `probe`, `addon` (`-race`), `nx-addon check`, `npm run test:parity`, `npm run build`, `npm run build:web`, Rust `cargo test --lib` (11/11)
  - [x] Hashem: `tools/check.sh` (`ALL OK`), Linux `go test -mod=vendor -race`
- [x] **Phase 6: End-to-end lab verification**
  - [x] Ubuntu 24.04 (`panellab`) offline `install.sh --binary-file` + systemd non-root `jafar` user + HTTPS `/health` + first-login forced password change + `--uninstall --purge`
  - [x] Live `jafar-addon-linux-arm64` (`/health` 200, `/.well-known/nx-addon.json`, `/api/nx/agent-install-cmd`)
  - [x] macOS Apple Silicon release `Jafar.app` v1.0.0 + `Jafar_1.0.0_aarch64.dmg` (`arm64` arch check + 15-second launch smoke test)
- [ ] **Phase 7: Go/No-Go report (STOPPED — awaiting user GO before tagging/releasing/NX directory PR)**
