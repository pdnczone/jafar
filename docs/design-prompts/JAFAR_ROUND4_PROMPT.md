# Jafar round 4: fuller Home, multi-server, pro results, mobile, Settings, correct NX topology

The logo is now correct, keep it exactly. The Iran / Abroad territories work. This round
raises the craft and fixes structure. Keep the Signal Lab tokens, fonts and colors.

## 0. Use the design skills (read before designing)
Design skills are in `.agent/skills/` in this repo. Each has a `SKILL.md` (start there) and
may have a `references/` folder. Read and follow them; they are part of this spec.
Also use any design, frontend or testing skills you have installed yourself.

| Skill | Use it for |
| --- | --- |
| `frontend-design` | Overall aesthetic direction and avoiding the templated look. Read first. |
| `apple-design` | Apple HIG-level craft: hierarchy, spacing, navigation, dark mode, layouts across desktop and mobile. Use its review checklist on every screen. |
| `design-elevation` | Polishing functional screens into a finished product (Home, Best SNIs, Settings). |
| `interaction-design` | Motion, micro-interactions, state machines: Scan button morph, packets, accordion rows, copy feedback. |
| `design-systems` | Tokens and component specs: keep everything token-based and consistent. |
| `ux-writing` | All labels, verdicts, empty states, errors, EN and FA. |
| `accessibility-audit` | WCAG 2.2 AA check: contrast in both themes, focus order, keyboard, touch targets, reduced motion. |
| `design-critique` | Self-review: before sending screenshots, critique each screen with this skill and fix what it finds. |
| `webapp-testing` | Playwright: drive the app, capture the screenshots and video, test at 375, 768 and 1440 widths. |

In your report, list which skills you used and the main issues each one made you fix.

## 1. Logo presence
The logo is too small and stuck in a corner.
- Expanded sidebar (default on screens >= 1280px): full wordmark at the top, ~36px tall.
- Collapsed rail: the glasses icon at 40px, not 24px.
- Home "Not connected" state: the large wordmark (~120px tall) above the map, with its
  pupil animation, as the welcome moment.
- Login page (web/server mode) and About: large wordmark centered.
- Never redraw it; always use the components built from assets/brand/*.svg.

## 2. Multiple servers
Not just one Iran + one foreign server.
- Users can add any number of Iran servers and foreign servers.
- The map shows all of them: Iran servers stacked in the Iran zone, foreign servers stacked
  in the Abroad zone, each a node with name + status dot. More than 4 per side: show 3 and a
  "+N" node that expands.
- Selecting what to test: click nodes to select (selected = accent outline). Lines are drawn
  only between selected pairs. Quick presets above the map: "All", "Last used", and saved
  groups. The selection is remembered.
- Top bar pill shows the active selection: "2 Iran → 3 Abroad" (click opens the selector).
- Results are per pair; Home shows the best SNIs across the selected pairs, and each result
  says which pairs it works on.

## 3. Map visuals
- The wall must read as a wall instantly: a solid, full-height barrier with brick courses
  (offset rows), not a column of small squares. The gate (opening) is where traffic passes.
- Zones clearly different in BOTH themes (two distinct surface tones), labels 14px medium,
  muted. Light theme: wall, zones and lines need >= 3:1 contrast.
- Node illustrations ~20% larger. "Your PC" dims when local mode is off.

## 4. Scan button
The current Scan button is too small and easy to miss.
- A large hero button under the map: ~64px tall, min 320px wide, rounded 12px, accent fill,
  the glasses icon on the left with its pupils animating on hover, label "Scan" (or
  "Scan 5 servers" when several are selected), and a quiet keyboard hint (⌘↵ / Ctrl+↵).
- Pressed state, focus ring, and hover lift (1px translate + slightly brighter fill, no glow).
- While scanning, the button morphs (shared layout animation) into the progress bar + Cancel.
- In the top bar, keep a small Scan button too, so it's reachable from every screen.

## 5. Scanning motion
- The map shows the FLOW, not one SNI's path. Remove the static amber wavy line.
- A packet every ~150ms, 6–8px dot with a short trail. Green ones pass the gate and reach
  the globe; red ones hit the wall and burst; amber ones slow down and wobble through.
  Use the real outcome ratios.
- Live feed fixes: no duplicate domains (key by unique result id), no overlapping rows
  (fixed row height + AnimatePresence + layout animation), max 5 rows.

## 6. A fuller Home
Home is too empty. Under the map + Scan button, add (all real data, no fake KPIs, no grid
of stat cards):
- **Best SNIs** (see 7): the main block.
- **Status line** for the fleet: each selected server with status dot, agent state and
  last-seen time, in one compact horizontal list.
- **What changed**: a short list of notable changes since the previous scan, e.g.
  "www.samsung.com dropped from A to C on Tehran-Shatel-01", "3 new SNIs passed",
  each with an icon and a time. Hidden if nothing changed.
- **Trend**: a small chart of pass rate across the last 10 scans (one line, labeled axis
  ends, no gradient), with the next scheduled scan time.
- **Current config check**: if the user's currently used SNI is known (NX mode, or entered
  once in Settings), show its live grade and a warning when it degrades.
Layout: two columns on wide screens (Best SNIs left, wider; status/changes/trend right),
one column on narrow screens. Consistent 24px gaps. No big empty areas.

## 7. Best SNIs: replace the three boxes
Three equal boxes are not user-friendly. Design a ranked list instead:
- A ranked leaderboard of the top 10 (expandable to all), one row each: rank, domain,
  grade badge, signal strip, latency, which pairs it works on (small server chips), trend
  arrow vs the last scan, and a Copy button on the row.
- Row #1 is visually distinguished (slightly larger, accent edge on the inline-start side),
  not a separate giant card.
- Clicking a row expands it inline (accordion, smooth height animation): per-pair results,
  mini path with a check/X per step (PC · Iran · wall · Abroad · site, labeled icons),
  checks list, and all copy options. Remove the cryptic `○─○─▯─○─○` row.
- Grouping headers: "Use these" (A/B), "Maybe" (C), collapsed "Don't use" (F).
- Empty state when nothing passed: the glasses illustration + "Add more SNIs" action.

## 8. Copy actions
Split button on every result:
- Main action: **Copy SNI** (just the domain, e.g. `www.hetzner.com`).
- Dropdown: **Copy inbound JSON** (full VLESS REALITY inbound), **Copy realitySettings**,
  **Copy serverNames + dest**, and in NX mode **Apply to…** (inbound or tunnel profile, see 11).
- Feedback: the button turns into a check + "Copied" for 1.5s.

## 9. Settings redesign
Make Settings beautiful and easy:
- Two-pane layout: section list on the inline-start side (General, Servers, Scanning,
  Scoring, Appearance, Security, NX Panel, About), content on the other side. On mobile,
  the list is its own screen that drills into each section.
- Each section is a set of grouped rows: label + one-line hint on the left, control on the
  right, hairline dividers, consistent 52px row height. No walls of inputs.
- Servers: list of servers with role badge (Iran / Abroad), status, agent state, edit, and
  an Add button. Drag to reorder.
- Scoring: weight sliders with a live preview of how the current top 3 would re-rank.
- Appearance: theme cards (Dark / Light / System) showing a mini preview; language switch.
- Security (server mode): password, 2FA, sessions.
- Danger zone at the bottom of relevant sections, visually separated.
- A search field at the top of Settings that filters rows.
- Unsaved changes: a sticky bar at the bottom with Save / Discard.

## 10. Mobile and responsive
Optimize for phones (web/server mode is used on phones) and narrow windows:
- Breakpoints: >= 1280 sidebar expanded, 768–1279 icon rail, < 768 bottom tab bar
  (Home, Results, Library, Settings) and no sidebar.
- On < 768 the map turns vertical: Iran zone on top, wall horizontal in the middle,
  Abroad zone below. Packets travel top to bottom.
- Scan button becomes a sticky full-width button at the bottom (above the tab bar).
- Best SNIs rows become two-line rows; copy is a single tap target.
- Touch targets >= 44px, no hover-only actions, respects safe areas.
- Test at 375×812, 768×1024 and 1440×900.

## 11. NX mode: correct topology (re-plan, don't build yet)
Read docs.nx-panel.org/use/tunnels first. Facts that change the plan:
- In a tunnel, users connect to the RELAY (usually in Iran) and traffic leaves from the
  ORIGIN (abroad). The relay holds the template and inbounds.
- So "node has a REALITY inbound → abroad" is wrong for tunnel setups. Use that signal only
  for nodes in no tunnel.
- In a tunnel setup, the SNI that crosses the filter is the tunnel PROFILE's REALITY
  setting (REALITY is the tunnel default), not the inbound's. Test SNIs for the tunnel
  profile; "Apply" targets the tunnel profile (`tunnels:write`). Inbound apply
  (`pool:write`) only for direct setups.
- Tunnel mode sets the test direction:
  - Reverse (default): ORIGINS dial the relay, so the ClientHello goes abroad → Iran. The
    probe runs on the foreign node and the responder on the Iran relay.
  - Direct: the relay dials the origins (Iran → abroad), like the normal test.
- A relay can be outside Iran (e.g. Turkey). GeoIP/ASN is the primary country signal;
  tunnel role only corroborates. Conflicts → low confidence, ask the user on the map
  (drag the node to the right zone; remember the choice).
- New nodes (`node.connected`) are classified and appear on the map automatically with a
  "New" badge.
- Testing needs an agent on nodes (addons can't run commands on nodes): per node "Enable
  testing" with "Install over SSH" (one-time credentials, never stored, TOFU) or "Copy
  install command" (one-time pairing token).
- API: verify every route and scope against the panel's own `/api/openapi.json` (docs
  show `/api/v1/...`, the spec shows `/api/...`). Every POST/PUT/PATCH/DELETE sends
  `Idempotency-Key`.
- On the map, draw the detected topology: relay → origin arrows labeled with the tunnel
  name and mode, and direct pairs as plain lines.
Deliver a revised plan: topology detection, test direction per pair, agent placement per
mode, and what gets applied where. Wait for my OK.

## Process
1. Build 1–10.
2. Screenshots: Home (all states) and Settings in dark EN, dark FA, light EN, plus Home at
   375×812 (dark FA) and 768×1024.
3. A 20–30 second 60fps video of a full multi-server scan from Ready to Done, including
   the results list filling in.
4. Then the revised NX plan (11).
