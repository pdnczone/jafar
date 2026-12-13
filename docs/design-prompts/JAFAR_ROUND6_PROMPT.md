# Jafar — Round 6: every screen to the same level as Home

Round 5 fixed the map logic (Your PC is a peer in the Iran zone), the live-feed overlap
(verified in the video), the pair matrix and the fleet summary. Good work. Keep all of it.

This round is NOT only about Home. Up to now only Home got real design attention. Results,
Library, every Settings section, every dialog, the onboarding and the empty/error states
must reach the same quality. When you are done, there must be no screen that still looks
like the "before" version.

Before you start, re-read the design skills in `.agent/skills/` (frontend-design,
apple-design, design-elevation, interaction-design, design-systems, ux-writing,
accessibility-audit, design-critique, webapp-testing). Run `design-critique` on every
screen before you capture it, and in the report list per screen what the critique found
and what you changed.

---

## 0. Logo: bigger, without the box (again)

The sidebar logo is still small. The glasses sit inside a dark square tile, which shrinks
them to ~36px. The user has asked three times; treat it as a hard requirement.

- Remove the dark square tile behind the glasses everywhere in the app chrome. The glasses
  sit directly on the sidebar surface.
- Expanded sidebar: header height 72px. Glasses mark 64px wide, "Jafar" at 24px semibold,
  vertically centred together. The collapse button moves out of the header into the
  sidebar footer (where it already is in the rail).
- Collapsed rail: rail width 72px, glasses 44px wide, centred, no tile.
- Mobile top bar: glasses 36px wide + "Jafar" 18px.
- Use the real `assets/brand/jafar-icon.svg` geometry (just the glasses group, cropped to
  its own bounds, not the 1024 square with padding — that padding is why it looks small).
- Tagline "SEES EVERY SNI" only where the wordmark is at least 80px tall (About, login,
  welcome).
- Show me a before/after crop of the sidebar header, expanded and collapsed, at 1x and 2x.

## 1. Add-server dialog (redesign)

The current dialog (IP / Port / Username / SSH key|Password / "Key path or password" /
Connect) has these problems:
- "Key path or password" is one field for two things, although the segmented control
  already chose the method. The label must follow the choice.
- Placeholder (185.141.104.22) and real values (root, 22) look almost the same. It is
  unclear what is filled in and what is an example.
- The Connect button is dark green with dark text: it looks disabled even when it is not.
- No name, no role, no key-file picker, no passphrase, no host-key step, no feedback while
  connecting.

New dialog, 480px wide, 8px radius, same tokens as the rest of the app:
1. Title row: server icon + "Add Iran server" / "Add foreign server" (role preselected
   from where the user clicked "+" on the map). A small Iran | Abroad segmented control to
   change role.
2. Fields, in this order, each with a label above and a clear placeholder in `--muted`
   that is visibly an example ("e.g. 185.141.104.22"):
   - Name (optional, auto-filled from host, e.g. "Tehran-Shatel-01")
   - Host + Port on one row (port 22 prefilled as a real value)
   - Username (root prefilled)
   - Auth: segmented control SSH key | Password
     - SSH key: a file row showing the chosen key ("~/.ssh/id_ed25519") with a "Choose…"
       button that opens the native file picker; the app auto-detects keys in ~/.ssh and
       offers them in a small dropdown. Passphrase field appears only if the key is
       encrypted.
     - Password: password field with show/hide eye.
3. Primary button: full width, `--accent` background, `#0B0C0E` text, 44px tall, label
   "Connect". Disabled state is visibly different (40% opacity, no hover).
4. Connecting state: the button becomes a progress line with steps that tick in place:
   "Reaching host → Checking host key → Signing in → Installing agent". On error, the
   failed step turns red with one short reason ("Port 22 closed", "Wrong password") and
   the button comes back as "Try again".
5. First connect: the TOFU fingerprint step appears inside the same dialog (not a second
   modal): SHA256 fingerprint in mono, split into groups of 4, "Trust and continue" /
   "Cancel". If the key changed since last time: red block, "Host key changed", both
   fingerprints, and "Trust new key" needs a second click.
6. Success: dialog closes, the node animates into its zone on the map with a short spring.
7. Esc closes, Enter submits, focus starts in Host, tab order follows the visual order.
8. Same design for the "Edit server" dialog and for the "Enable testing" dialog in NX mode.

## 2. Home: remaining fixes

1. **Map size: keep it as it is now.** The current Ready and Done map sizes (and how the
   map grows and shrinks between them) are approved. Do NOT make the map any smaller than
   it is in round 5, in any state. Visual polish inside the map is fine; reducing its size
   is not.
2. **Copy SNI on every row is noise.** Only row #1 shows the filled "Copy SNI" button.
   Other rows show a ghost copy icon that becomes the full split button on hover/focus/
   selection. On mobile every row keeps a compact copy icon (no hover on touch).
3. **What changed:** server names must not break mid-word ("Tehran-Shatel-\n01"). Put the
   server name in a mono chip that never wraps; the sentence wraps around it.
4. **Pass rate chart:** the "58% → 80%" label sits in the middle of the x-axis and reads
   like an axis tick. Move it next to the 80% headline as a delta ("+22 pts"), keep the
   x-axis to "-10" and "Now".
5. **During a scan at 0/120** the Best SNIs area shows "No SNIs passed / Add more SNIs",
   which reads as a failure. While scanning, show skeleton rows that fill in as results
   arrive.
6. **FA arrows are inconsistent:** the top-bar chip "2 ایران ← 3 خارج" is correct (in RTL
   the arrow points from Iran toward abroad). But the collapsed map strip on mobile reads
   "ایران → خارج", where the arrow points back at Iran. Use one direction-arrow component
   that flips with `dir`, and check every arrow in FA.

## 3. Results screen (full redesign, same system as Home)

Not reviewed since round 2; bring it to Home's level.
- Top: run picker (date, servers, count) as a clean dropdown, `dir="ltr"` for dates;
  compare toggle "vs previous run".
- Filter bar: grade chips (A, B, C, F with counts), server-pair filter using the same dot
  matrix as Home, search. Chips show counts and an active state.
- Default view: grouped list "Use these / Maybe / Don't use", same row component as Home
  Best SNIs (one component, not a copy).
- "Detailed" toggle: dense table (36px rows, sticky header, sortable, j/k/Enter).
- Detail panel (right side, 440px): grade hero, path diagram for that SNI (which pairs
  passed, which got reset), checklist with icons, Iran-VPS vs Your PC side by side,
  "Technical details" collapsed (ASN, issuer, SAN, OCSP, jitter, X25519...), and the
  Copy split button at the bottom, sticky.
- History lives here: a "History" tab with per-SNI stability sparklines over the last N
  runs and grade changes.
- Empty state: glasses illustration + "No scans yet" + Scan button.

## 4. Library screen (full redesign)

- Header: count, search, "Add SNIs" split button (Paste list / Import file / Find new SNIs).
- Rows: domain (mono), category chip, provider, last grade badge, last-tested time,
  favourite star, blacklist action in a "…" menu.
- Left filter column (or top chips on narrow widths): All, Favourites, Blacklisted, by
  category, by provider, "Never tested".
- Bulk select with a bottom action bar: Test selected, Add tag, Blacklist, Export.
- "Find new SNIs" (Discover) opens as a full-height side sheet with the rate-limit
  warning, the foreign server picker and live results that can be added with one click.
- Import: drag-and-drop zone accepting TXT/CSV/JSON, with a preview of what will be added,
  duplicates marked.

## 5. Settings: make it look designed, not like a form dump

Current problems: content column is ~630px and left-aligned, leaving a huge empty right
half; the settings nav floats with a big empty gutter on its left; rows are tiny (13px)
with a lot of empty space below; General has only 4 rows; Scoring sliders are 80px wide;
server rows have a bare trash icon; Security is three lines.

- Layout: settings nav (220px) + content (max 720px), the pair centred as one block in the
  available width. No empty gutter before the nav.
- Each section starts with a section title (20px) and a one-line subtitle in `--muted`.
- Group rows into cards with a small group title above each card (e.g. General → "Language
  & region", "This computer", "Agent").
- Rows: 56px min height, 14px label, 13px description, control right-aligned (left in RTL).
- **Servers:** each server as a row with role badge, status, host in mono, last seen, and a
  "…" menu (Edit, Re-test, Re-pin host key, Remove). Remove asks for confirmation inline.
  Drag handle only on hover. "Add server" opens the new dialog from section 1.
- **Scanning:** concurrency, timeouts, attempts per SNI, schedule (with a small visual
  weekly picker), and the danger zone (Clear scan history) at the bottom in a red-bordered
  card.
- **Scoring:** sliders full width of the control column (240px+), live value, the "Live
  top 3 preview" as a sticky card that animates reordering when weights change, and
  "Reset to defaults".
- **Appearance:** theme as three visual preview tiles (Dark / Light / System), language as
  two tiles (English / فارسی) showing a tiny preview of the layout direction, density
  (Comfortable / Compact).
- **Security:** web UI password (Change), 2FA with a QR setup flow, active sessions list
  with device, IP, last active and "Sign out", audit log link.
- **NX Panel:** connection status card (panel URL, version, scopes granted with a check per
  scope), detected topology summary, "Re-detect", and the agent limits.

### About (rewrite)

The About page is an empty box with the logo. Make it a real page:
1. Large wordmark (≥80px tall, with the tagline), version, build date, a "Check for
   updates" button.
2. "What is Jafar" — 2–3 short sentences in plain language, EN and FA. Use this copy
   (polish it, keep it short):
   - EN: "Jafar finds the best SNI for your VLESS REALITY setup. It tests hundreds of
     domains from your own servers inside Iran, through the filter, to your servers
     abroad, and tells you which ones pass, which get reset, and which are slow. Then you
     copy the winner into your config with one click."
   - FA: «جعفر بهترین SNI رو برای کانفیگ VLESS REALITY پیدا می‌کنه. صدها دامنه رو از
     سرورهای خودت داخل ایران، از پشت فیلتر، تا سرورهای خارجت تست می‌کنه و نشون می‌ده
     کدوم رد می‌شه، کدوم ریست می‌خوره و کدوم کنده. بعد بهترینش رو با یه کلیک کپی
     می‌کنی توی کانفیگت.»
3. "What it's good for" — three or four small items with icons, one line each:
   - Find SNIs that actually pass from Iran today, not from a list on the internet.
   - Test from your VPS and from your own internet side by side.
   - Get warned when the SNI you use now starts failing.
   - Works as a desktop app, on a Linux server, or as an NX Panel addon.
4. "How it works" — a small 4-step strip using the same visual language as the map: Your
   servers in Iran → the filter (wall) → your servers abroad → grade + copy.
5. Links row: GitHub, Report a problem, Licence, Open-source licences.
6. Footer, centred, at the very bottom of the page, in `--muted` 13px:
   **"DNC made this"** — same text in both languages (do not translate it). A small
   glasses icon before it is fine. Nothing else on that line.

## 6. Onboarding and global states

- First run (no servers): big wordmark with tagline, one line, and two large choice cards:
  "Add Iran server" and "Test from this PC only". No other UI until one is chosen.
- Every screen has a designed empty state, a skeleton state that matches the final layout,
  and an inline error state. Show them in the report.
- Toasts: one style, bottom-centre, 3s, with undo where an action is reversible
  (remove server, blacklist, apply in NX).
- Focus rings visible on every interactive element (2px `--accent-text`, 2px offset).

## 7. NX topology map

- Tunnel labels ("tunnel-eu · reverse") are clipped by the wall and overlap the lines.
  Place labels on the abroad side of the wall, on a solid background pill, never on top
  of the wall, never clipped.
- Lines cross each other. Order nodes in each zone so tunnel pairs face each other, and
  route lines with gentle curves that do not cross where avoidable.
- The awaiting-agent node (dashed, "+") needs a clear "Enable testing" affordance on the
  node itself, not only in Fleet status.

## 8. Consistency pass across the whole app

- One row component for SNIs (Home, Results, Library), one server-chip component (map,
  strip, settings, dialogs), one grade badge, one copy split button.
- Same page header pattern on every screen: title 20px, optional subtitle, actions right.
- Same spacing scale and card style everywhere; no screen-specific hard-coded sizes.
- All icons Lucide 16px stroke 1.5, except the brand glasses.
- Check every screen in EN and FA, dark and light.

---

## Deliverables

1. Logo before/after crops (section 0).
2. Screenshots at 1440×900, dark EN + dark FA + light EN for: Home Done, Results (list),
   Results (detail panel open), Results History, Library, Library Discover sheet,
   Add-server dialog (empty, filled, connecting, TOFU, error), every Settings section
   including the new About (scroll to the footer), onboarding.
3. Mobile 375×812 dark FA: Home Done, Results, Library, Settings, Add-server dialog.
4. Per-screen design-critique notes and what changed.
5. A 20–30s video: first run → add server dialog → TOFU → scan → copy SNI → open Results
   detail → Settings → About.

Do not move on to new features until every screen in the list above is done.
