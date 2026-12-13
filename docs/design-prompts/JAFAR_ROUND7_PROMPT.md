# Jafar — Round 7: sidebar navigation + Jafar inside Hashem

Round 6 is approved. The logo is finally the right size, Results, Library, About (with
"DNC made this") and the add-server dialog are at Home's level. Keep all of it. The map
size stays exactly as it is now.

This round has two parts: a small design fix (Part A) and a big integration (Part B).
Do Part A first, show it, then plan Part B and wait for my OK before you build it.

Keep using the design skills in `.agent/skills/` for Part A.

---

## Part A — Sidebar navigation: bigger and properly designed

The nav items (Home, Results, Library, Settings) are now much smaller than the new logo
above them: ~13px labels, 16px thin icons, 36px rows, and a faint active state. They look
like an afterthought next to the 64px glasses. Redesign the whole sidebar as one piece.

- **Size:** rows 44px tall, label 15px medium, icons 20px (stroke 1.75), 12px gap between
  icon and label, 8px radius, 4px vertical gap between rows. Sidebar width 248px.
- **Active item:** filled `--raised` background, label in `--text`, icon in
  `--accent`, plus the 3px accent bar on the inline-start edge, full row height, rounded.
  It must be obvious from across the room which page you are on.
- **Hover / press / focus:** hover = subtle `--raised` at 60%, press = scale 0.98 for
  80ms, focus = 2px `--accent-text` ring. Spring transition of the active pill between
  items (shared layout animation, not a fade).
- **Live info on items** (small, right-aligned, mono, `--muted`):
  - Home: a status dot (green = all servers ready, amber = some need attention).
  - Results: count of "Use these" SNIs from the last run, e.g. `5`.
  - Library: total SNIs, e.g. `120`.
  - Settings: an amber dot only when something needs attention (update available,
    host key changed, agent missing).
  During a scan, the Home item shows a thin progress ring instead of the dot.
- **Grouping:** a 1px divider and 16px space between the main pages (Home, Results,
  Library) and Settings; Settings sits at the bottom of the sidebar, above the footer.
- **Sidebar footer:** a compact "connected servers" block (e.g. `2 Iran · 3 Abroad` with
  status dots), the collapse button, and (in Hashem mode, Part B) a "Back to Hashem" link.
- **Collapsed rail (72px):** icons 22px centred in 48px square hit areas, same active
  style (pill + bar), tooltips with the label and the live info on hover.
- **Mobile bottom bar:** icons 24px, labels 11px, 56px tall + safe area, active item with
  the accent icon and a small pill behind it; same live badges.
- **RTL:** everything mirrored (bar on the right, counts on the left), numbers stay LTR.

Deliverable for Part A: screenshots of the sidebar expanded and collapsed, dark EN, dark
FA, light EN, at 1x and 2x, and the mobile bottom bar in dark FA. Include one shot with
the hover state and one during a scan.

---

## Part B — Jafar as an addon inside the Hashem panel

### Context: what Hashem is

Hashem is DNC's own tunnel panel (Iran server ↔ foreign servers, tunnels with GRE+FRP,
Backhaul, Xray Reality, etc., with a central panel that manages many servers as nodes).
- Local repo: `/Users/pdnczone/hashem-panel` (GitHub: `pdnczone/hashem-panel`).
- Language: Go (`panel/*.go`), web UI in `panel/app.js` + `panel/*.css`, shell in
  `hashem.sh`, docs in `docs/` (EN + FA).

**Before writing anything in that repo, read:** `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`,
`GLOSSARY.md`, `docs/NODES.md`, `docs/XRAY_TUNNEL.md`, `docs/API.md`,
`docs/ERROR_CODES.md`, `panel/sentinel.go` (+ its tests), `panel/node.go`,
`panel/node_api.go`, `panel/xray.go`, and the Sentinel part of `panel/app.js`
(search `sentinel`). Follow that repo's rules exactly. In particular:
- **Do not touch the license code** (`panel/license.go`, `HasFeature`, the Pro gates,
  trust anchors, `pro_ok`, the lock screens). Jafar is not gated by a license in this
  round; it is available to every Hashem install.
- Work on a new branch in the Hashem repo (e.g. `feat/jafar-addon`), never on `main`.
  Do not tag, release, sign the NX manifest or push without my OK.
- Keep Hashem's style: its error codes, its audit log, its atomic writes, EN + FA strings,
  CHANGELOG entry, docs page (`docs/JAFAR.md` + `docs/JAFAR.fa.md`), tests next to code.

### The model to copy: Sentinel

Sentinel is already an optional addon inside Hashem. Jafar must be integrated the same
way, so a Hashem user sees a consistent pattern:

| Sentinel today | Jafar must do the same |
| --- | --- |
| `panel/sentinel_bundle.tar.gz` embedded with `go:embed` | `panel/jafar_bundle.tar.gz` (the `jafar-server` linux build + web UI + probe binaries + SHA256SUMS) |
| Installs to `/opt/sentinel`, `sentinel.service` | `/opt/jafar`, `/var/opt/jafar`, `jafar.service` |
| Random port 30000–39999, `credentials.txt` | Same range, never the same port as Sentinel or Hashem |
| HTTPS with the panel's own certificate (systemd drop-in) | Same: `jafar.service.d/hashem-tls.conf` |
| `status.json` (schema 1) read by Hashem for the dashboard | `/opt/jafar/status.json` schema 1: last scan time, top 3 SNIs with grade, current SNI per Xray tunnel and its state, servers ready/total, stale flag |
| Self-upgrade when the bundle hash changes after `hashem update` | Same (`.hashem-bundle` stamp) |
| `GET/POST /api/sentinel` (status, install, start, stop, uninstall) | `GET/POST /api/jafar` with the same actions |
| `E-SENTINEL-xx` error codes | `E-JAFAR-01…` in `docs/ERROR_CODES.md` |
| Nav item + badge in `app.js`, section with Install / Open | A **Jafar** nav item next to Sentinel, same card style: Install, Open, Start/Stop, Uninstall (keep data / purge), health summary |
| Telegram bot menu entry | 🛠 Tools → Jafar: last scan, top 3, "Scan now", "Apply best SNI to tunnel X" (admin only) |
| Backups without secrets | Jafar's DB included in Hashem backups, without its session secrets |

### Single sign-on

Opening Jafar from Hashem must not ask for another password.
- At install, Hashem and Jafar exchange keys (Hashem's panel key → Jafar's trusted issuer).
- "Open Jafar" in Hashem mints a short-lived (60s), single-use, signed token for the
  logged-in Hashem admin; Jafar verifies it and creates its own session.
- Roles follow Hashem: a Hashem Viewer is read-only in Jafar (can see results, cannot
  scan, apply or change settings).
- Jafar's own login stays available (for direct access), with the credentials Hashem
  shows in the Jafar card.
- In Hashem mode Jafar shows a "Back to Hashem" link in its sidebar footer and uses
  Hashem's light/dark and language setting.

### Servers come from Hashem automatically (the core requirement)

Every server in Hashem must appear in Jafar with no manual step: no SSH form, no IPs to
type, no keys.
1. Hashem exposes a **local-only** fleet API for Jafar (bound to 127.0.0.1 or a unix
   socket, authenticated with a token in a 0600 file under `/opt/jafar`):
   `GET /api/jafar/fleet` → this server + every node from `nodes.json`: id, name,
   `side` (iran | foreign), public IPv4/IPv6, kind (panel | core), online, last seen,
   and every tunnel: its Iran end, its foreign end, engine, carrier, ports, and for Xray
   tunnels the Reality profile (SNI, direct/reverse).
   Plus an event stream (SSE) for changes: node added/removed/renamed, online/offline,
   tunnel created/deleted/changed.
2. Jafar mirrors it live: a new node in Hashem appears on Jafar's map within seconds with
   the "New" badge; a removed node disappears (its history is kept); a renamed node is
   renamed. Iran/Abroad placement comes from Hashem's `side` (authoritative). GeoIP is
   only a fallback when `side` is empty.
3. In Hashem mode the "+ Add server" buttons in Jafar change to "Add in Hashem" and open
   Hashem's own Add-a-server flow. One source of truth: Hashem.
4. **Running probes without SSH:** use Hashem's existing node channel (the one the central
   already uses to relay calls to nodes, recorded as `via_central`). Add a node-side
   capability in Hashem (both panel and `hashem-node` core) that runs the `jafar-probe`
   binary with a JSON job and streams its JSONL back over that channel. The central
   relays it to Jafar. The probe binary ships inside Hashem's bundle (checksum verified),
   so nodes need no download. The same path runs the foreign-side responder.
   Apply the agent limits from round 5 (nice, memory cap, max concurrency, never bind
   Hashem's, Sentinel's or tunnel ports).
5. **Pairs come from tunnels:** default test pairs are the real Hashem tunnels (Iran end
   → foreign end). "All Iran × all Abroad" is an option. The map draws Hashem's tunnels
   between the nodes with their names, like the NX topology view.

### One ecosystem: Hashem, Sentinel and Jafar work together

- **Xray tunnels:** Hashem's Xray tunnel page already has a small built-in SNI tester
  (`xrayTestSNIs` in `panel/xray.go`) and a Reality SNI per link (`Profile.SNI`). When
  Jafar is installed:
  - that tester gets a "Find the best with Jafar" button that opens Jafar filtered to
    that tunnel's pair;
  - each Xray Reality tunnel shows its current SNI's Jafar grade next to it;
  - Jafar's "Apply" can set a tunnel's Reality SNI through Hashem's own API: show the
    diff, confirm, apply on both ends together, and roll back automatically if the
    tunnel does not come up within 45 seconds (same behaviour as Hashem's carrier swap).
    Recorded in Hashem's audit log as `via_jafar`.
- **Sentinel:** Sentinel already diagnoses "the SNI looks filtered". When it does, and
  Jafar is installed, the alert and the incident page add "Jafar suggests: <top SNI>
  (grade A)" with an "Apply" action that goes through the flow above. Jafar's "current
  SNI" watch uses Sentinel's live state when Sentinel is installed, instead of probing
  again.
- **Alerts:** Jafar's alerts (current SNI degraded, scheduled scan finished, a better SNI
  appeared) go through Hashem's existing alert channels (webhook, Telegram, and Bale where
  Hashem uses it), not a separate setup.
- **Dashboard:** Hashem's dashboard gets a small Jafar card (from `status.json`): last
  scan, top SNI with grade, and any tunnel whose SNI is graded C or worse.
- **Updates:** `hashem update` updates Jafar too (bundle hash), like Sentinel.

### Jafar desktop app ↔ Hashem

The desktop app should also join this ecosystem:
- New onboarding choice: "Connect to Hashem" (panel URL + a Hashem API token, TOFU on the
  panel's certificate). All Hashem servers are imported and kept in sync over the same
  fleet API (remote, token-scoped), and probes run through Hashem's node channel, so the
  desktop needs no SSH access either.
- Settings → Servers shows a "Managed by Hashem" source with a link to the panel.

### Constraints

- Hashem must work exactly as before when Jafar is not installed; nothing in Hashem
  depends on Jafar being present.
- A Jafar crash never affects tunnels, the panel or Sentinel.
- No secrets in URLs, logs or `status.json`. Fleet API tokens rotate on reinstall.
- Tests in Hashem: install/upgrade/uninstall lifecycle (like `sentinel_lifecycle_test.go`),
  fleet API output, SSE events, SSO token (expiry, replay, wrong issuer), Viewer is
  read-only, apply + automatic rollback, the probe relay over the node channel.
- Tests in Jafar: fleet mirroring (add / remove / rename / side change), pairs from tunnels.

### Process for Part B

1. Read the Hashem files listed above and write a short plan: the files you will add or
   change in each repo, the fleet API schema, the SSO token format, the node-channel probe
   protocol, the `status.json` schema, the UI changes in Hashem (screens), and how you
   will test it without real servers (Hashem has lab tests you can follow).
2. Wait for my OK.
3. Build it, then show: Hashem's Jafar card (not installed / installing / running), the
   Hashem dashboard card, the Xray tunnel page with the Jafar grade and button, a Sentinel
   incident with the Jafar suggestion, Jafar opened from Hashem (SSO, map filled with
   Hashem's nodes and tunnels), and a 20–30s video: install Jafar in Hashem → open →
   servers already there → scan → apply SNI to an Xray tunnel → tunnel healthy.
