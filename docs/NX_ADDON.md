# Jafar as an NX Panel Addon

Jafar (`slug: "jafar"`, `api: 1`) is built on the official [`github.com/nx-panel/addon-kit`](https://github.com/nx-panel/addon-kit) (`v0.6.0`).

## Identity & Public Key

- **Publisher**: `pdnczone`
- **Slug**: `jafar`
- **Public Key (Ed25519, base64)**: `u+Deuq8Bv2jalLUrYY7o8CTKJHTZcfbBHM/VTHWoMEU=`
- **Manifest**: `nx-addon.json` (served byte-for-byte identically at `/.well-known/nx-addon.json`)
- **Checksums**: Every release publishes `SHA256SUMS` and `SHA256SUMS.sig` signed with the same key (`NX_ADDON_KEY` Actions secret).

## Verify a Release

```bash
go run github.com/nx-panel/addon-kit/cmd/nx-addon@v0.6.0 check nx-addon.json
go run github.com/nx-panel/addon-kit/cmd/nx-addon@v0.6.0 verify -pub "u+Deuq8Bv2jalLUrYY7o8CTKJHTZcfbBHM/VTHWoMEU=" nx-addon.json
go run github.com/nx-panel/addon-kit/cmd/nx-addon@v0.6.0 verify-sums -pub "u+Deuq8Bv2jalLUrYY7o8CTKJHTZcfbBHM/VTHWoMEU=" SHA256SUMS SHA256SUMS.sig
```

## Install

Needs NX Panel 0.3.0 or later. The panel's Addons page installs Jafar over SSH; it runs the release's `install.sh` as root:

```bash
install.sh --method script --version v1.2.0 --opt port=34822 --opt path=SECRET --opt admin_password=PASSWORD --panel-url https://panel.example --claim-code CODE
```

- `--method script` puts `jafar-addon` under systemd (`nx-addon-jafar`). `--binary-file F --sha256 HEX` uses a binary that is already on the host. The web UI, probes, SNI list and ASN table come from the same release and are checked against its `SHA256SUMS`.
- `--method docker` runs the compose stack (`deploy/compose.yml`) with the image `ghcr.io/pdnczone/jafar-addon:<version>`.
- Running it again updates in place. Answers (`/opt/nx-addons/jafar/.env`) and data are kept.
- `install.sh --uninstall` removes the addon and keeps its data; `--purge` deletes the data too.

Without any of these options, `install.sh` installs the standalone web panel (`jafar-server`) instead.

## What It Does in NX

- Reads your nodes, tunnels and inbounds when it is registered, when a node connects or disconnects, and every 5 minutes. It keeps them only in memory.
- The **NX Panel** page lists every REALITY inbound and tunnel profile with its SNI. **Change SNI** shows the change first and asks you to confirm.
- Only the site's name is changed: `tls.server_name`, `tls.reality.handshake.server` and `server_port` (443), and an inbound's `clientConfig.tls.server_name`, each only where it is already set. Targets that are not REALITY are refused.
- After an inbound's SNI changes, its users must refresh their subscriptions.
- **Undo** puts the old values back. The last 50 changes are kept in the data directory. Undo is refused when the SNI was changed again in NX.

## Sign-in

The addon serves everything under the install's **secret base path** (`path` option): the panel, its API and the routes NX Panel calls. Only `GET /health` also answers at the root, for the container health check.

The panel needs the admin sign-in (`admin`, with the install's `admin_password`). When that answer is empty, a password is generated on first start and printed once to the addon's log (`journalctl -u nx-addon-jafar` or `docker logs jafar-addon`). Change it under **Settings → Security**. Five wrong passwords lock that address out for 15 minutes.

## Scopes & Events

- Scopes: `nodes:read`, `tunnels:read`, `pool:read`, `tunnels:write`, `pool:write`.
- Events: `node.connected`, `node.disconnected`, `panel.addon_removed`.
- Health: `GET /health` returns HTTP `200`.
