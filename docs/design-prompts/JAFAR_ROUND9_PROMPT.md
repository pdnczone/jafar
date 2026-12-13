# Jafar — Round 9: full control of Hashem from Jafar (in Hashem and in the desktop app)

Start this round only after Round 8 is finished and I have reviewed it.

## Goal

When Jafar is connected to a Hashem panel (its central, usually the Iran server), Jafar
gets a new **Hashem** section that controls the whole Hashem fleet with Jafar's own UI:
every server, every tunnel, every setting. Anything a user can do in Hashem's web panel
must be possible from this section, both:
- in Jafar installed inside Hashem (Round 7/8), and
- in the Jafar desktop app (Windows / macOS / Linux), connected to the central over the
  network.

The section exists only while a Hashem panel is connected. Without Hashem, Jafar looks
exactly as it does now.

Through the central, the section also controls every node of that central (as Hashem's own
node picker does), so one connection = control of all panels.

## Hashem rules (unchanged)

Read `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `docs/dev/DEVELOPMENT.md`, `docs/API.md`,
`docs/NODES.md` again. Branch from `dev` (`feat/jafar-control`, on top of
`feat/jafar-addon`). **Do not touch the license code.** Pro features stay Pro: when the
connected Hashem has no license for a feature, Jafar shows Hashem's lock state for it (in
Jafar's design) and links to Hashem's license page. Never call a Pro route in a way that
skips Hashem's own check; Hashem enforces it on the server and Jafar must just show the
result. Do not push, tag, release or open a PR.

## 1. One source of truth: Hashem's API

Jafar must not re-implement Hashem's logic. Every action is a call to Hashem's existing
API (`docs/API.md`, 162 routes today), with Hashem's own validation, audit log, error codes
and rollback. Jafar is only a second UI for it.
- Generate a typed client from Hashem's route table (`tools/gen_docs.py` already produces
  `docs/API.md` from `panel/main.go`; extend it to also emit a JSON route manifest:
  method, path, auth, handler, Pro feature if any, and request/response shapes where
  the handler has a struct).
- **Parity test:** a test in the Jafar repo reads that manifest and fails if any Hashem
  route is not mapped to a Jafar screen/action or explicitly listed in an
  `excluded.json` with a reason (e.g. `login`, peer-to-peer routes that only servers call,
  `metrics-token`). So when Hashem adds a route later, the gap shows up immediately.
- Hashem's error codes (`E-...`) are shown in Jafar with Hashem's own message and fix
  text, in EN and FA.

## 2. Connecting the desktop app to Hashem (secure pairing)

Hashem today has sessions with cookies + CSRF for its own web page, and no way for an
outside app to sign in safely. Add a proper **"Connected apps"** feature to Hashem:
1. In Hashem: Settings → Access → **Connected apps** → "Pair an app". Hashem shows a
   one-time pairing code (and a QR) valid for 5 minutes, plus the panel's certificate
   fingerprint.
2. In Jafar desktop: onboarding choice / Settings → **Connect to Hashem**: panel URL +
   pairing code. Jafar shows the certificate fingerprint and asks the user to confirm it
   matches (TOFU, pinned afterwards; a change later is a loud red block, as with SSH).
3. Jafar generates an Ed25519 key pair on the device (private key in the OS keychain),
   sends its public key with the code. Hashem stores the device: name, platform, public
   key, the admin who paired it, role, created, last used, last IP.
4. Every request from the app is signed with the device key (method, path, body hash,
   timestamp, nonce; replay window 60s). Hashem maps a valid signature to a session with
   the pairing admin's role. No long-lived bearer token is ever sent.
5. If the admin has 2FA, pairing asks for the TOTP code, and sensitive actions (see 5)
   ask for it again in the app.
6. Connected apps list in Hashem: revoke one, revoke all; revoking cuts the app off
   within seconds (SSE closes, next request 401). The app shows "This device was removed
   from Hashem" and returns to the connect screen.
7. Hashem's panel port may be behind a random path, a domain or HTTPS from Let's Encrypt;
   the pairing works with all of these. If the panel is reachable only from inside Iran,
   say so in the error, do not just time out.
8. All of it audit-logged in Hashem as `via_app:<device name>`.

Jafar installed inside Hashem keeps using the SSO from Round 8 (no pairing needed).

## 3. The Hashem section in Jafar

A new sidebar item **Hashem** (Hashem's logo, small), placed between Library and Settings,
visible only while connected. Inside it, a second-level navigation that follows Hashem's
own structure, redesigned in Jafar's system (same tokens, components, map, motion):

- **Overview:** Hashem's dashboard: fleet health, all servers, tunnels up/slow/down,
  traffic, CPU/RAM/disk, alerts. The topology uses Jafar's map component (Iran zone, wall,
  Abroad zone) with Hashem's tunnels as lines through the wall, coloured by Hashem's health
  model, each with a label pill (name · engine · carrier · latency), packets moving.
- **Servers:** every server of the central (central + nodes, or standalone + peers), its
  role, kind (panel/core), version, health. Add a server (one-line join or over SSH with
  host-key confirmation, exactly as Hashem does), move, rename, remove, update nodes, open
  a server (all its pages then act on that server, like Hashem's node picker).
- **Tunnels:** list with filters, and **New tunnel** as a Jafar-style wizard: pick the Iran
  server and the foreign server on the map, pick the engine (GRE+FRP, Backhaul, Xray,
  Bagher, Spoof, IPv6 GRE Forward) with Hashem's path test result shown on each option,
  ports, carrier, then create both ends. Edit, restart both ends, carrier swap (with
  Hashem's automatic rollback shown live), remove both ends, path test, benchmark.
  For Xray Reality tunnels: Jafar's SNI grade and "Apply best SNI" right on the tunnel.
- **Cluster:** pools, hubs, failover / balance modes, DNS failover.
- **Customers:** plans, customers, their tunnels, usage, status pages.
- **Health & repair:** watchdog, autopilot, diagnostics (doctor), rescue, alerts, limits,
  traffic, performance tuning.
- **Sentinel:** its status and Install/Open, plus the Jafar ↔ Sentinel links from Round 7.
- **Panel settings:** access (port, path, domain), TLS, session settings, 2FA, Telegram
  bot, backups and restore, updates (panel and nodes), license (view and activate a key
  through Hashem's own route only), logs, audit log.
- **Terminal:** Hashem has a web terminal (`/api/term`). Include it in the desktop app only,
  with a clear "root shell on <server>" header, admin role only, and 2FA re-check. If it is
  safer to open Hashem's own terminal page in a window, do that instead and explain why.

Every screen: the same states as the rest of Jafar (empty, skeleton, inline error,
confirm for destructive actions with exactly what will change, undo where Hashem supports
it), EN and FA, dark and light, mobile layout.

## 4. Live updates

- Subscribe to Hashem's changes (extend the Round 8 fleet SSE to cover tunnels, health,
  alerts and long-running jobs such as installs, updates, path tests, benchmarks, carrier
  swaps). Long jobs show live progress in Jafar and keep running if the app is closed;
  reopening shows where they are.
- If the connection drops, show "Reconnecting to Hashem…" in the sidebar footer, keep the
  last known state read-only, and never queue writes to send later.

## 5. Safety for full control

- Roles from Hashem: a Viewer sees everything read-only; an Admin can change things.
- **Sensitive actions** need a typed confirmation (the server or tunnel name) and, with
  2FA, the TOTP code: remove a server, remove both ends of a tunnel, restore a backup,
  change access (port / path / domain / TLS), disable 2FA, uninstall, open the terminal,
  update all nodes.
- Changing the panel's address or port from the app: Jafar must follow the change (new URL
  shown by Hashem) and re-pin, and warn first that a wrong value can lock the user out, with
  Hashem's `ingress`-style recovery command shown.
- Nothing secret in Jafar's logs or crash reports (tunnel tokens, peer secrets, keys,
  passwords, bundle contents). Hashem's responses that contain secrets are shown masked
  with a "Reveal" that needs re-auth.
- Rate-limit pairing attempts in Hashem; lock out after 5 wrong codes, like its login.

## 6. Tests

- Hashem: pairing (expired code, wrong code lockout, 2FA), signed request verification
  (bad signature, replay, clock skew, revoked device), role mapping, `via_app` audit
  entries, revocation closing SSE, the route manifest generator.
- Jafar: the parity test (every route mapped or excluded with a reason), the signed client,
  certificate pin change, reconnect behaviour, Viewer read-only in every screen.
- An end-to-end lab test with a local Hashem (temp config dir, demo fleet, no root): pair
  the desktop app, create a tunnel from Jafar, swap its carrier, path-test it, remove it,
  and check Hashem's audit log has every step as `via_app`.

## 7. Process

1. Write the plan first: the Hashem changes (pairing, signed requests, route manifest,
   SSE), the Jafar screen map (every Hashem page → Jafar screen), the parity list with the
   excluded routes and reasons, and the security design. Wait for my OK.
2. Build Hashem's side first (pairing + signed API + manifest), then the Jafar section in
   this order: Overview, Servers, Tunnels (with the New tunnel wizard), then the rest.
3. Show: pairing from the desktop app (both sides), Overview with the topology, the New
   tunnel wizard step by step, a carrier swap live, Panel settings, a Viewer session,
   a revoked device, mobile FA, and a 30–45s video: pair → overview → create a tunnel →
   apply the best SNI → tunnel healthy.
