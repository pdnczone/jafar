<div align="center">

<img src="assets/brand/jafar-icon.svg" alt="Jafar" width="112">

# Jafar

**Finds the SNI that gets through. Tested live from your own servers in Iran, through the filter, to your servers abroad.**

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh)
```

[![Release](https://img.shields.io/github/v/release/pdnczone/jafar?include_prereleases&label=release&color=3DDC97&labelColor=111317)](https://github.com/pdnczone/jafar/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/pdnczone/jafar/release.yml?label=build&labelColor=111317)](https://github.com/pdnczone/jafar/actions/workflows/release.yml)
[![Platforms](https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-181B20?labelColor=111317)](#install)
[![Languages](https://img.shields.io/badge/English%20%7C%20%D9%81%D8%A7%D8%B1%D8%B3%DB%8C-181B20?labelColor=111317)](README.fa.md)
[![License](https://img.shields.io/badge/license-proprietary-181B20?labelColor=111317)](LICENSE)

[Install](#install) · [How it works](#how-it-works) · [Features](#features) · [Command line](#command-line) · [Build](#build-from-source) · [فارسی](README.fa.md)

<img src="docs/img/home.png" alt="Jafar home screen: Iran servers, the filter, foreign servers and the best SNIs" width="100%">

</div>

---

## Why Jafar

- **Tested where it matters.** Lists of "good SNIs" go stale in days and were never tested on your network. Jafar tests from your own Iran servers and your own internet, to your own foreign servers.
- **The same ClientHello as your clients.** The REALITY path test uses a real Chrome fingerprint (uTLS), so the filter sees exactly what it sees from `fp=chrome`.
- **One answer, not a spreadsheet.** Each SNI gets a grade from A to F and a one-line reason. Copy the winner as an SNI, as `realitySettings`, or as a full inbound.
- **Fits your panel.** Connects to [Hashem](https://github.com/pdnczone/hashem-panel) and runs inside NX Panel, shows your servers and tunnels, and can apply a new SNI to a tunnel with automatic rollback.

## How it works

```mermaid
flowchart LR
    PC(["Your PC"]) --> W
    IR["Iran servers"] --> W
    W{{"Filter"}} --> F["Foreign servers"]
    F --> S(["SNI site"])
```

1. **Add your servers.** An Iran server, a foreign server, or both. Your own PC counts as an Iran vantage point too.
2. **Scan.** Jafar checks each SNI for TLS 1.3, X25519, h2, a valid certificate and no redirects, then sends real REALITY handshakes from Iran to your foreign server and watches for resets, timeouts and throttling.
3. **Pick and copy.** The best SNIs come first, grouped as *Use these*, *Maybe* and *Don't use*.

## Install

### Linux server (web panel)

Run on the Iran server as root:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh)
```

It installs Jafar as a service on a random port and prints its address with a username and password:

```text
Jafar is running.
URL:      https://<server-ip>:<port>/<path>/
Username: <user>
Password: <password>
```

| Option | What it does |
| --- | --- |
| `--port N` · `--path P` · `--user U` | Choose them yourself instead of random |
| `--domain example.com` | Use a Let's Encrypt certificate |
| `--binary-file FILE` | Install offline, when GitHub is slow or filtered |
| `--uninstall [--purge]` | Remove Jafar, optionally with its data |

Running the command again updates Jafar and keeps your data.

### Desktop app

Download from [Releases](https://github.com/pdnczone/jafar/releases/latest):

| System | File |
| --- | --- |
| macOS (Apple Silicon · Intel) | `.dmg` |
| Windows (x64) | `.exe` or `.msi` |
| Linux (x64) | `.AppImage` or `.deb` |

The builds are not signed yet. On macOS, if you see *"Jafar is damaged and can't be opened"*, run this once:

```bash
xattr -dr com.apple.quarantine /Applications/Jafar.app
```

On Windows, choose **More info → Run anyway**.

### With Hashem

Open **Hashem** in Jafar (desktop app or Linux web panel) and sign in with your Hashem address, user name and password. The password is not saved and nothing is installed on Hashem. You see your REALITY tunnels and servers, and can change a tunnel's SNI on both ends; if the tunnel does not come back up, the old SNI is restored. Changing Xray tunnels needs Hashem Pro.

### Inside Hashem 3.4 – 3.5.0

Open **Jafar** in Hashem's menu and press **Install**. This works in Hashem 3.4 and 3.5.0 only; later releases no longer include Jafar.

### NX Panel addon

Install from the NX Panel addon directory (slug `jafar`), or run:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh) --method script
```

Use `--method docker` for the Docker Compose deployment (`deploy/compose.yml`, image `ghcr.io/pdnczone/jafar-addon`). Jafar auto-detects your Iran/Abroad nodes and tunnel direction, and applies winning SNIs with diff preview and Undo.

## Features

- **Network map:** your PC and Iran servers, the filter, your foreign servers and the SNI site, with every server pair shown live during a scan.
- **Many servers:** test any number of Iran and foreign servers together, and see which pairs pass for each SNI.
- **REALITY path test:** a short-lived responder on the foreign server, or your existing Xray inbound on port 443.
- **Grades with reasons:** configurable scoring weights, and an Advanced view with every measured value.
- **History:** scheduled re-scans, and what changed since the last one.
- **Secure by default:** SSH host keys checked on first connect (TOFU), secrets kept in the system keychain, and an offline ASN database, so nothing leaks to third-party APIs.
- **English and Persian**, light and dark.

## Command line

On a Linux server:

```text
jafar status            Service state and version
jafar url               Print the panel address again
jafar reset-password    Set a new password
jafar set port|path|user
jafar update            Update to the latest release
jafar logs              Follow the service log
jafar uninstall         Remove Jafar
```

## Requirements

- **Linux server:** Ubuntu 20.04+, Debian 11+ or a RHEL-family system, `amd64` or `arm64`, root access.
- **Desktop:** macOS 11+, Windows 10+, or a recent 64-bit Linux.
- **For the REALITY path test:** a foreign server you can reach by SSH.

## Build from source

You need Node.js 20+, Go 1.27+ and Rust.

```bash
./probe/scripts/build-probes.sh
```

```bash
npm install
```

```bash
npm run tauri dev
```

Tests: `(cd core && go test -race ./...)`, `(cd probe && go test ./...)`, `(cd addon && go test ./...)`, `(cd src-tauri && cargo test)` and `npm run build`.

Server bundles (web panel, `jafar-server`, probes, SNI list and ASN table): `./scripts/build-hashem-bundle.sh <version>`.

## License

Jafar is made by **[pdnczone](https://github.com/pdnczone)**. © pdnczone, all rights reserved (see [LICENSE](LICENSE)). You may install and use the official releases; copying, modifying or redistributing the source needs the author's permission.

---

<div align="center">

<img src="assets/brand/jafar-icon.svg" alt="" width="22"> &nbsp;**DNC made this**

</div>
