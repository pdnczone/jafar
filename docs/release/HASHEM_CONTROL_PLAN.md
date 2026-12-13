# Phase 2 Plan: Full Hashem Control from Jafar

## 1. Architecture: One Source of Truth
- **Hashem (`feat/jafar-control` on top of `feat/jafar-addon`)**:
  - `tools/gen_docs.py` is extended to emit `docs/api_manifest.json` alongside `docs/API.md` and `docs/ERROR_CODES.md`.
  - Every route entry includes: `method`, `path`, `auth`, `handler`, `pro_feature` (detected by inspecting the handler body for `HasFeature` / `requireFeature` without touching license code), `category`, and error code catalog (`code`, `http`, `message_en`, `message_fa`, `fix_en`, `fix_fa`).
  - `requireAuth` (`panel/auth.go`) and `requireCSRF` (`panel/security.go`) accept Ed25519-signed requests from paired apps (`X-App-Device`, `X-App-Timestamp`, `X-App-Nonce`, `X-App-Signature`), following the existing `nodeRelayed(r) || botRelayed(r)` pattern:
    - Reuses the Phase 1.1 Connected Apps pairing (pinned DER fingerprint + HMAC-bound code + Ed25519 device key).
    - Enforces `viewer` role read-only on all non-GET/HEAD requests on the server.
    - Audits every mutating call as `via_app:<device name>`.
    - Never touches `panel/license.go`, `HasFeature`, or Pro gates — Pro features return Hashem's own lock response.
  - `/api/app/fleet/events` SSE is extended to publish `tunnel`, `health`, `alert`, and `job` events so long-running jobs survive app close and resume on reopen.

## 2. Jafar Typed Client & Parity Test
- `src/lib/hashem/manifest.json` — copied from Hashem's `docs/api_manifest.json`.
- `src/lib/hashem/excluded.json` — explicit list of server-only/browser-only routes (e.g. `/api/login`, `/api/peer/*`, `/api/rescue/*`, `/metrics`, `/api/metrics-token`, `/api/jafar/fleet/*` local socket routes) with a reason for each.
- `src/lib/hashem/routeMap.ts` — maps every remaining Hashem route to a Jafar screen and action.
- `src/lib/hashem/client.ts` — typed client calling `api.hashemSignedRequest(method, path, body)` (desktop pinned TLS) or `/api/hashem/proxy/...` (Hashem addon SSO), translating `E-XXXX-NN` codes into Hashem's own EN/FA message + fix text.
- `scripts/test-hashem-parity.mjs` — fails CI if any route in `manifest.json` is neither in `routeMap.ts` nor in `excluded.json` with a reason.

## 3. Jafar "Hashem" Section (9 Screens)
Shown in the sidebar ONLY while connected to Hashem (desktop paired or Hashem SSO addon):
1. **Overview**: fleet health, servers, tunnels up/slow/down, CPU/RAM/disk, traffic, alerts, topology on Jafar's map.
2. **Servers**: central + nodes (or standalone + peers), node picker ("Open server"), add (one-line join or SSH), rename, move, update, remove (typed name + TOTP).
3. **Tunnels**: filterable list + **New tunnel** wizard (map server pick -> engine with Hashem path test result -> ports/carrier -> create both ends), edit, restart, carrier swap with live rollback, remove both ends, path test, benchmark, Xray Reality SNI grade + "Apply best SNI".
4. **Cluster**: pools, hubs, failover/balance modes, DNS failover (respects Pro lock).
5. **Customers**: plans, customers, tunnels, usage, status pages (respects Pro lock).
6. **Health & repair**: watchdog, autopilot, doctor, rescue, alerts, limits, traffic, performance.
7. **Sentinel**: status, Install/Open, Jafar ↔ Sentinel links.
8. **Panel settings**: access (port/path/domain with recovery command warning & URL follow), TLS, sessions, 2FA, Telegram, backups & restore, updates, license (via Hashem's own route), logs, audit log.
9. **Terminal**: desktop only, admin only, 2FA re-check; opens Hashem's own terminal page in a dedicated window (safer than proxying raw PTY WebSockets through an extra layer; preserves Hashem's native WS auth/origin checks).

## 4. Safety & Live State
- Viewer role: read-only badge, all write actions disabled in UI and rejected 403 on server.
- Sensitive actions (remove server/tunnel, restore, access/TLS change, disable 2FA, uninstall, terminal, update all nodes): typed confirmation + TOTP when 2FA is enabled.
- Disconnect: sidebar footer shows "Reconnecting to Hashem…", last known state read-only, writes never queued.
- Secret fields masked with "Reveal" requiring re-auth; never written to logs or crash reports.
