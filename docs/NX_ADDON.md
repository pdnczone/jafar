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

## Install Methods

- **Script (`systemd`)**:
  ```bash
  bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh) --method script
  ```
- **Docker Compose**:
  ```bash
  bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh) --method docker
  ```
  Image: `ghcr.io/pdnczone/jafar-addon:1.1.0` (`deploy/compose.yml`).

## Sign-in

The addon serves everything under the install's **secret base path** (`path` option): the panel, its API and the routes NX Panel calls. Only `GET /health` also answers at the root, for the container health check.

The panel needs the admin sign-in (`admin`, with the install's `admin_password`). When that answer is empty, a password is generated on first start and printed once to the addon's log (`docker logs jafar-addon`). Change it under **Settings → Security**. Five wrong passwords lock that address out for 15 minutes.

## Scopes & Events

- Scopes: `nodes:read`, `tunnels:read`, `templates:read`, `pool:read`, `tunnels:write`, `pool:write`.
- Events: `node.connected`, `node.disconnected`, `tunnel.created`, `tunnel.updated`, `tunnel.deleted`, `panel.addon_removed`.
- Health: `GET /health` returns HTTP `200`.
