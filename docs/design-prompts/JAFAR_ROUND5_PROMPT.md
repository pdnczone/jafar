# Jafar round 5: polish pass + NX plan approved

Round 4 is a big step forward: the wall, multi-server map, hero Scan button, ranked list
and Settings structure are right. Keep them. Keep using the skills in `.agent/skills/`
(run `design-critique` and `accessibility-audit` again before reporting).

## 1. Map logic fix: "Your PC" is a source, not a hop
Right now Your PC connects to the Iran servers, which says "traffic goes PC → Iran server".
That's wrong: in local mode the PC is itself in Iran and tests straight through the wall.
- Your PC sits in the Iran zone as a peer of the Iran servers (stacked with them, visually
  distinct as a laptop), and draws its own line to the wall gate.
- No line between Your PC and the Iran servers.

## 2. Layout and density
- At 1440×900 the map + Scan button fill the whole first screen and Best SNIs starts at the
  bottom edge. After a scan exists, the map collapses to a compact strip (~200px tall,
  same nodes, smaller) so Best SNIs and the right column are visible above the fold.
  Clicking the strip or starting a scan expands it again (animated height).
- Node pills keep the same width in every state (no truncation in Ready that isn't in
  Done; no layout shift). Use a fixed width that fits names up to 20 characters; truncate
  longer names with a tooltip.
- On Home, hide the small top-bar Scan button (the hero button is there). Show it on other
  screens.

## 3. Best SNIs list
- The pair chips ("Shatel-01 → FSN1-02 …") repeated on every row are noise. Replace them
  with a compact pair matrix: a tiny grid of dots (rows = Iran sources, columns = foreign
  servers), green/amber/red per pair, plus "5/6 pairs". Hover/tap shows the names. The full
  per-pair breakdown stays in the expanded row.
- Trend indicator: clear icon + delta ("▲ 2", "▼ 1", "new") in ok/fail text color, not a
  tiny arrow or a dash. No indicator when unchanged.
- Keep Copy SNI as the split button; only row #1 uses the filled style.

## 4. Right column
- Fleet status: don't list five identical "Agent ready · 2m" lines. Show a summary
  ("5 of 5 ready") with the server dots in a row; list only servers with problems
  (offline, agent missing, outdated), each with a fix action.
- Make sure Current config, Fleet status, What changed and Trend all fit in the right
  column beside the list at 1440×900 after the map collapses.

## 5. Live feed bug (still there)
At ~36/120 two rows overlap ("www.microsoft.com" over "swcdn.apple.com"). Fix for real:
fixed row height, `AnimatePresence mode="popLayout"`, unique keys per result, max 5 rows,
and test it at 4× playback speed in the video.
At 120/120, the scanning panel must hand over to Done automatically (no lingering Cancel).

## 6. Logo
The sidebar wordmark is still small, and the tagline "SEES EVERY SNI" is unreadable at that
size. In the sidebar: glasses + "Jafar" only (no tagline), the glasses at least 40px wide
and the text 20px. Show the tagline only where the wordmark is >= 80px tall (welcome screen,
login, About).

## 7. Mobile (375×812)
- The map shows only 1 Iran and 1 foreign server though 2 → 3 are selected. Show all
  selected nodes (stacked, "+N" overflow) including Your PC.
- After a scan, the map collapses on mobile too (it currently takes most of the screen).
- Bidi bug: "+1" renders as "1+" in FA. Wrap counts, IPs, domains and latency in
  `dir="ltr"` / `<bdi>`.
- Chips must not overflow the card; the pair matrix (3) solves most of this.

## 8. Settings
- General page is sparse and has "Clear scan history" in its danger zone; that belongs
  under Scanning (or a Data section). Each danger zone only in its own section.
- On Settings, collapse the main app sidebar to the icon rail automatically, so there aren't
  three columns.
- Content column max width ~760px, centered in the remaining space.
- Show me every section (General, Servers, Scanning, Scoring with live preview, Appearance,
  Security, NX Panel, About), not only General.

## 9. NX plan: approved, with these notes
The revised topology plan (GeoIP primary, tunnel role corroborating, REALITY-inbound signal
only for non-tunnel nodes, test direction per tunnel mode, apply to tunnel profile vs
inbound) is approved. Build it with these additions:
- Updates: check whether the API offers PATCH or only PUT for tunnels/inbounds. If only
  PUT, do read-modify-write: GET the full object, change only the REALITY serverNames/dest,
  PUT it back, with `Idempotency-Key`, and re-GET to verify. Never send a partial object
  to a PUT.
- Before applying, show a diff (old SNI → new SNI, which tunnel/profile or inbound, which
  nodes are affected) and require confirmation. Keep an "Undo" that restores the previous
  value.
- The agent runs next to nx-node: it must never bind ports nx-node uses. Responder ports
  are chosen from a free range and opened only for the test duration. Remind the user the
  port must be allowed in the server's firewall (the panel doesn't open ports).
- Agent resource limits: low CPU priority (nice), memory cap, and a max concurrency, so
  tests never affect real users on the node.
- Unit tests for `core/nxclassify` covering: Iran relay + DE origin (reverse), TR relay,
  direct setup without tunnels, conflicting signals, user-pinned overrides.
- Demo fixture for NX mode: a fake panel with 2 tunnels (one reverse, one direct) and 1
  direct node, so the map topology can be screenshotted.

## Deliver
1. Fixes 1–8, then screenshots: Home Ready and Done (map collapsed) in dark EN, dark FA,
   light EN; mobile 375×812 dark FA (Ready and Done); every Settings section in dark EN.
2. A new 20–30s video including the live feed at normal and 4× speed.
3. Then build the NX mode (9) and show the NX demo topology on the map.
