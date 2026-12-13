# Jafar — Round 8: Part A approved, Part B approved with changes

## Part A (sidebar): approved

The sidebar now matches the logo's weight, the active pill is obvious, and the mobile bar is
good. Two small fixes, no new screenshots needed beyond one crop each:
1. The collapsed rail's footer shows `5 ●`, which reads as nothing. Show the same info as
   the expanded footer in compact form: two stacked dots with counts (`2` Iran, `3` Abroad)
   and a tooltip "2 Iran · 3 Abroad".
2. The "collapsed dark FA" capture shows the English sidebar. Re-capture the collapsed rail
   in FA (RTL) so I can check the mirrored bar and tooltips.

## Part B (Jafar inside Hashem): approved with these changes

Branching from `dev` as `feat/jafar-addon` is correct (Hashem's CONTRIBUTING says so), and
using `panel/web/src/*.js` + `tools/build_web.py`, `lib/*.sh` + `tools/build_sh.py` and
`tools/gen_docs.py` is correct. Keep the license code untouched. Apply these changes to the
plan, then build.

### 1. Do not embed the Jafar bundle in the Hashem binary
Sentinel's bundle is ~315 KB. Jafar's bundle (jafar-server + web UI + probe binaries for
amd64 and arm64) will be tens of MB. Embedding it would make every Hashem binary and every
`hashem update` that much bigger for all users, including those who never install Jafar,
and Iran servers pay for every MB.
- On **Install**, Hashem downloads the Jafar bundle for the server's arch from the Jafar
  GitHub release, falling back to Hashem's existing mirror (`dlMirror` in
  `panel/dlmirror.go`, `https://pdnczone.com/dl/`).
- The expected SHA-256 of each bundle version is pinned in Hashem's source (a small
  `jafar_version.go`), and the bundle is checked before it is unpacked. Wrong hash = refuse.
- Offline install: accept an uploaded bundle file (same hash check), and a CLI path
  `hashem jafar install --file <path>`.
- Self-upgrade: when a new Hashem version pins a newer Jafar version, upgrade the same way
  (download + verify), not from an embedded copy.

### 2. A dedicated SSO key, not `node.key`
`node.key` is the panel's identity on the node channel. Do not reuse it to sign SSO tokens.
Generate a separate Ed25519 key for Jafar SSO at install (`/etc/gre-panel/jafar-sso.key`,
0600, inside Hashem's config dir), write only its public key for Jafar, and rotate both on
reinstall. Everything else in the SSO design (fragment token, 60s, single-use `jti`, Viewer
read-only) is good.

### 3. Hashem without a central (the common case)
Many Hashem users have no central and no nodes: an Iran panel and one or more foreign
panels linked only by tunnels and the **Peer Link**. The plan only covers `nodes.json` and
the node channel. Add:
- **Fleet:** when there is no central, the fleet is this server plus every tunnel's other
  end (main / `peer:<id>`), with its side, address and tunnel details taken from the
  tunnel config.
- **Probes and responder:** run over the node channel when both ends are nodes of one
  central; otherwise over the Peer Link (the same fallback Hashem already uses for carrier
  swap and path test). Add `jafar.probe` / `jafar.respond` as Peer Link calls with the
  same checks.
- **No Hashem on the other end** (or an old version): Jafar still runs the Iran-side tests
  (TLS, DNS, reachability) and marks the REALITY path test for that pair as "needs Hashem
  ≥ <version> on the foreign server", with an "Update it" link to Hashem's own update flow.
- **Where Jafar is installed:** on a central, it sees the whole fleet. On a standalone
  panel, it sees that panel's tunnels. On a node, the Jafar card says "Install Jafar on
  your central panel" and links there. Document this in `docs/JAFAR.md`.

### 4. How the probe reaches nodes
The plan runs `/usr/local/lib/hashem/jafar-probe`, but nodes (especially `hashem-node`
cores) won't have it if only the central installed Jafar.
- The central sends the probe binary for the node's arch over the channel (or Peer Link)
  the first time it is needed, with its SHA-256. The node stores it in Hashem's state dir,
  checks the hash before every run, and replaces it when the version changes.
- No download from the internet on nodes.
- The probe on an Iran server that carries real tunnel traffic must also respect a CPU
  ceiling (e.g. stop starting new attempts above 70% CPU) on top of nice / memory /
  concurrency, and pause while Hashem's Autopilot or a carrier swap is running.

### 5. Applying an SNI to an Xray tunnel
Good plan (diff, both ends, 45s rollback, `via_jafar`). Add:
- Before applying, check the new SNI **from the foreign server** too (TLS 1.3, X25519, h2,
  valid cert): with REALITY the foreign server dials that domain as its `dest`. If the
  foreign-side check fails, block Apply with the reason.
- Update every REALITY field that depends on the SNI on both ends (server side `dest` and
  `serverNames`, client side `serverName`), not only one field. Read Hashem's Xray profile
  code to find them all.
- If the tunnel is used by sold customers (Hashem's Customers feature), say how many in the
  confirm step.
- One tunnel at a time; no bulk apply in this round.

### 6. Desktop "Connect to Hashem": move to a later round
Hashem has no general scoped API-token system for outside clients today (only the NX link).
Building one is a security feature of its own. For this round, ship Jafar inside Hashem
only. Keep the desktop "Connect to Hashem" option in the plan as a later milestone, with a
note of what Hashem would need (scoped tokens: read fleet, run probe; revocable; listed in
Settings → Access).

### 7. Other small points
- Fleet API: prefer the unix socket; if loopback TCP is used, bind 127.0.0.1 only and
  check the token in constant time.
- SSE: send a full `snapshot` on connect and after any gap in event ids, so a missed event
  never leaves Jafar out of sync.
- `status.json`: keep it free of IPs and secrets (as planned), and read it with a size
  limit like Sentinel's.
- Telegram "Apply best SNI": admin only, and it must go through the same check + confirm +
  rollback flow, with a confirm button in the chat.
- Another Claude session may run a separate design experiment on a branch named
  `exp/jafar-design` in the same repo. Do not touch or merge that branch.

### Process
1. Update the plan with the changes above (a short diff of the plan is enough) and start
   building; no need to wait for another OK unless something here is impossible.
2. Run Hashem's full checks (`go vet`, `go build`, `go test ./...`, `go test -race ./...`,
   `tools/check.sh`) and Jafar's tests.
3. Show the screenshots and the 20–30s video listed in Round 7 Part B, plus: install from
   the mirror with a hash check, a standalone (no central) Hashem with two peers, a pair
   marked "needs Hashem update", and an Apply blocked by the foreign-side check.
4. Do not push, tag, release or open a PR.
