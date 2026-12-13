# Jafar v1.0.0 & Hashem v3.4.0 — Release Progress

Started: 2026-12-13
Updated: 2026-12-13 17:08

## Step 1 (Remaining Tests & Verification)
- [x] **1.1 Hashem upgrade on two Ubuntu 24.04 VMs (`hashem-iran` + `hashem-foreign`)**:
  - Installed v3.3.3 from public installer on both VMs.
  - Upgraded both to v3.4.0 candidate; `gre-panel.service` active, `panel.json` & license state unchanged, `FAILED_SERVICES=0`.
  - Live E2E against `hashem-iran`: Login 200 -> Turn on HTTPS for apps (`SHA256:21:19:...`) -> HMAC-bound pairing (Admin + Viewer, `server_hmac` verified) -> Admin signed `/api/app/fleet` 200 -> Viewer GET 200 & POST 403 -> Audit log contains `via_app:Jafar-Mac-E2E` -> Revoke 200 & next signed call 401.
  - Captured real screenshots of Hashem v3.4.0 (`r9-hashem-v340-connected-apps.png`, `r9-hashem-v340-jafar-modal.png`).
- [x] **1.2 Debian 12 (`jafar-deb12` VM)**:
  - Offline `install.sh --binary-file` -> non-root `jafar` user -> `jafar.service` active -> HTTPS `/health` 200 -> login (`must_change_password: true`) -> password change -> `/api/auth/me` -> `--uninstall --purge`.
- [x] **1.3 Docker (`panellab` VM)**:
  - Built `deploy/Dockerfile` (Go 1.27 + Alpine 3.21) -> `ghcr.io/pdnczone/jafar-addon:1.0.0`.
  - Ran `install.sh --method docker` -> `jafar-addon` up -> `/health` 200 -> `/.well-known/nx-addon.json` verified signed.
- [x] **1.4 Full NX Panel 0.3.0 (`panellab` VM)**:
  - Installed official NX Panel 0.3.0 (`--github`), seeded admin, verified `/api/events` exact catalog (`node.connected`, `node.disconnected`, `panel.addon_removed`), updated & re-signed `nx-addon.json`, verified `/api/addons/preview` parses signed manifest and `/health` 200.
- [x] **1.5 Desktop on macOS**:
  - Installed `Jafar_1.0.0_aarch64.dmg` to `/Applications/Jafar.app`, verified `1.0.0` Info.plist and clean launch (`INSTALLED_APP_RUNNING=OK`).
- [ ] **1.6 CI**:
  - Hashem PR #39 (`7834ec3`): `ci/go`, `ci/shell`, `gosec`, `Security & Integrity CI` ALL GREEN; waiting on `ci/lab`.
  - Jafar `release.yml` dry-run (`49115553973`): `Unit Tests` GREEN; waiting on 4-platform `build-installers` + `build-server-and-addons`.

## Step 2 (Signing)
- [x] **2.1 Jafar NX addon key**: generated at `~/keys/jafar-addon.key` (`chmod 600`), public key `u+Deuq8Bv2jalLUrYY7o8CTKJHTZcfbBHM/VTHWoMEU=`, signed `nx-addon.json` + `addon/nx-addon.json`, set `NX_ADDON_KEY` secret in `pdnczone/jafar`, added `docs/NX_ADDON.md` and `SHA256SUMS.sig` signing to `release.yml`.
- [x] **2.2 Hashem v3.4.0 NX manifest**: signed with `/Users/pdnczone/hashem-nx-addon.key`, copied to `panel/nx-addon.json`, verified `ok: hashem 3.4.0 (api 1)` / `signed by: developer`.

## Step 3 (Release — starts immediately once Step 1.6 CI is green)
- [ ] 3.1 Tag & publish Jafar `v1.0.0`, verify downloaded assets + `SHA256SUMS.sig`, test README one-liner on clean VM, verify `ghcr.io/pdnczone/jafar-addon:1.0.0` public
- [ ] 3.2 Mirror note (`pdnczone.com/dl/jafar/`)
- [ ] 3.3 Mark `v0.0.1` as broken pre-release
- [ ] 3.4 Pin Jafar `1.0.0` published bundle hashes in Hashem PR #39, wait for green CI
- [ ] 3.5 Merge PR #39 -> `dev` -> `main`, tag Hashem `v3.4.0`, verify `build-panel.yml` + `SHA256SUMS.sig`
- [ ] 3.6 Verify from public downloads (`hashem update`, online Jafar Install, desktop v1.0.0, NX addon)
- [ ] 3.7 Submit Jafar to `addons.nx-panel.org` with public key
