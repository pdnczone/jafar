#!/usr/bin/env bash
# The NX panel may start this with sh; the rest of the file needs bash.
if [ -z "${BASH_VERSION:-}" ]; then
  if [ -f "$0" ]; then exec bash "$0" "$@"; fi
  echo "Please run this installer with bash." >&2
  exit 1
fi
set -euo pipefail

VERSION="${JAFAR_VERSION:-1.2.0}"
REPO="pdnczone/jafar"

OPT_DIR="/opt/jafar"
DATA_DIR="/var/opt/jafar"
SVC="jafar-panel.service"
SVC_FILE="/etc/systemd/system/${SVC}"
# The name up to 1.1, also used by Hashem's Jafar addon. Hashem releases without
# that addon delete a service of this name, so the standalone panel left it.
OLD_SVC="jafar.service"
OLD_SVC_FILE="/etc/systemd/system/${OLD_SVC}"
CLI_BIN="/usr/local/bin/jafar"
SYS_USER="jafar"

# The NX addon lives apart from the standalone server.
NX_DIR="/opt/nx-addons/jafar"
NX_UNIT="nx-addon-jafar"
NX_UNIT_FILE="/etc/systemd/system/${NX_UNIT}.service"

PORT=""
URL_PATH=""
ADMIN_USER=""
DOMAIN=""
BINARY_FILE=""
METHOD="script"
METHOD_GIVEN=0
SHA256=""
PANEL_URL=""
CLAIM_CODE=""
NX_OPTS=()
NX_MODE=0
STANDALONE=0
DO_UNINSTALL=0
DO_PURGE=0

die() { echo "install: $*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Jafar Linux installer
Usage: install.sh [options]

Standalone web panel:
  --port N             Listen port (default: random 20000-59999)
  --path P             URL base path (default: random 12-char path)
  --user U             Admin username (default: admin)
  --domain DOMAIN      Use Let's Encrypt HTTPS for DOMAIN
  --binary-file FILE   Offline install from a local jafar-server binary or bundle .tar.gz
  --uninstall          Remove Jafar service and binary (keeps /var/opt/jafar)
  --purge              With --uninstall, also delete the data
  --standalone         With --uninstall, leave an NX addon on this host alone

NX addon (any of --version, --sha256, --opt, --panel-url, --claim-code, or --method docker):
  --method script|docker  systemd unit or compose stack (default: as installed, else script)
  --version vX.Y.Z     Release to install
  --binary-file FILE   Use this jafar-addon binary instead of downloading it
  --sha256 HEX         The SHA-256 that binary must have
  --opt KEY=VALUE      port, path or admin_password; repeat for each
  --panel-url URL      The NX panel's address
  --claim-code CODE    The one-time code the panel registers the addon with
  --uninstall [--purge]   Remove the addon; --purge also deletes its data
Running it again updates in place and keeps earlier answers and data.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port|--path|--user|--domain|--binary-file|--method|--version|--sha256|--opt|--panel-url|--claim-code)
      [[ $# -ge 2 ]] || die "$1 needs a value" ;;
  esac
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --path) URL_PATH="${2#/}"; URL_PATH="${URL_PATH%/}"; shift 2 ;;
    --user) ADMIN_USER="$2"; shift 2 ;;
    --domain) DOMAIN="$2"; shift 2 ;;
    --binary-file) BINARY_FILE="$2"; shift 2 ;;
    --method) METHOD="$2"; METHOD_GIVEN=1; shift 2 ;;
    --version) VERSION="$2"; NX_MODE=1; shift 2 ;;
    --sha256) SHA256="$2"; NX_MODE=1; shift 2 ;;
    --opt) NX_OPTS+=("$2"); NX_MODE=1; shift 2 ;;
    --panel-url) PANEL_URL="$2"; NX_MODE=1; shift 2 ;;
    --claim-code) CLAIM_CODE="$2"; NX_MODE=1; shift 2 ;;
    --standalone) STANDALONE=1; shift ;;
    --uninstall) DO_UNINSTALL=1; shift ;;
    --purge) DO_PURGE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

case "$METHOD" in
  script) ;;
  docker) NX_MODE=1 ;; # the image is the addon
  *) die "--method script or --method docker" ;;
esac
VERSION="${VERSION#v}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]] || die "--version takes a release tag such as v1.2.0"
GITHUB_BASE="https://github.com/${REPO}/releases/download/v${VERSION}"
MIRROR_BASE="https://pdnczone.com/dl/github.com/${REPO}/releases/download/v${VERSION}"

require_root() {
  if [[ "$(id -u)" -ne 0 ]]; then
    echo "Please run as root (e.g. sudo bash install.sh)." >&2
    exit 1
  fi
}

# Only this script's own old service: Hashem's addon wrote another description.
old_service_is_ours() {
  grep -qx 'Description=Jafar SNI Scanner Server' "$OLD_SVC_FILE" 2>/dev/null
}

remove_old_service() {
  old_service_is_ours || return 0
  systemctl disable --now "$OLD_SVC" 2>/dev/null || true
  rm -f "$OLD_SVC_FILE"
}

do_uninstall() {
  require_root
  if command -v systemctl >/dev/null 2>&1; then
    systemctl disable --now "$SVC" 2>/dev/null || true
  fi
  remove_old_service
  rm -f "$SVC_FILE" "$CLI_BIN"
  rm -rf "$OPT_DIR"
  if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload 2>/dev/null || true
  fi
  if [[ "$DO_PURGE" -eq 1 ]]; then
    rm -rf "$DATA_DIR"
    [[ -e "$NX_DIR" ]] || userdel "$SYS_USER" 2>/dev/null || true
    echo "Jafar uninstalled and data purged."
  else
    echo "Jafar uninstalled. Data kept in ${DATA_DIR}."
  fi
  exit 0
}

nx_compose() {
  docker compose -f "${NX_DIR}/compose.yml" --env-file "${NX_DIR}/.env" "$@"
}

nx_uninstall() {
  require_root
  if [[ -f "$NX_UNIT_FILE" ]]; then
    systemctl disable --now "$NX_UNIT" 2>/dev/null || true
    rm -f "$NX_UNIT_FILE"
    systemctl daemon-reload
  fi
  if [[ -f "${NX_DIR}/compose.yml" ]] && command -v docker >/dev/null 2>&1; then
    if [[ "$DO_PURGE" -eq 1 ]]; then nx_compose down --volumes; else nx_compose down; fi
  fi
  if [[ "$DO_PURGE" -eq 1 ]]; then
    rm -rf "${NX_DIR:?}"
    [[ -e "$OPT_DIR" || -e "$DATA_DIR" ]] || userdel "$SYS_USER" 2>/dev/null || true
    echo "Jafar addon removed and its data deleted."
  else
    # compose.yml stays: a later --purge needs it to delete the volume.
    rm -rf "${NX_DIR:?}/app"
    echo "Jafar addon removed. Data kept."
  fi
  exit 0
}

if [[ "$DO_UNINSTALL" -eq 1 ]]; then
  if [[ -d "$NX_DIR" && "$STANDALONE" -eq 0 ]]; then
    nx_uninstall
  fi
  do_uninstall
fi

require_root

detect_arch() {
  case "$(uname -m)" in
    x86_64|amd64) echo "amd64" ;;
    aarch64|arm64) echo "arm64" ;;
    *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
  esac
}

ARCH="$(detect_arch)"
ASSET_BIN="jafar-server-linux-${ARCH}"
ASSET_BUNDLE="jafar-bundle-v${VERSION}-linux-${ARCH}.tar.gz"

download_with_fallback() {
  local name="$1" dest="$2"
  if curl -fsSL --connect-timeout 15 "${GITHUB_BASE}/${name}" -o "$dest" 2>/dev/null; then
    return 0
  fi
  echo "GitHub download slow or unavailable, falling back to pdnczone.com mirror..."
  curl -fsSL --connect-timeout 20 "${MIRROR_BASE}/${name}" -o "$dest"
}

verify_sha256() {
  local file="$1" sums="$2" name="$3"
  local expected actual
  expected="$(awk -v f="$name" '$2 == f || $2 == "*"f {print $1; exit}' "$sums")"
  if [[ -z "$expected" ]]; then
    echo "Checksum for ${name} not found in SHA256SUMS" >&2
    exit 1
  fi
  actual="$(sha256sum "$file" | awk '{print $1}')"
  if [[ "$actual" != "$expected" ]]; then
    echo "SHA-256 mismatch for ${name}: expected ${expected}, got ${actual}" >&2
    exit 1
  fi
}

# Create dedicated non-root system user
ensure_user() {
  id -u "$SYS_USER" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$SYS_USER"
}

# envquote VALUE: quoted so that systemd's EnvironmentFile and docker
# compose both read it literally (as nx-panel/addon-template does).
envquote() {
  local v="$1"
  if [[ "$v" != *\'* ]]; then
    printf "'%s'" "$v"
    return
  fi
  v="$(printf '%s' "$v" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
  [[ "$METHOD" != docker ]] || v="$(printf '%s' "$v" | sed 's/\$/$$/g')"
  printf '"%s"' "$v"
}

# setenv KEY VALUE: replace or add one line of the addon's .env.
setenv() {
  local tmp="${NX_DIR}/.env.tmp"
  (umask 077; { grep -v "^$1=" "${NX_DIR}/.env" 2>/dev/null || true; printf '%s=%s\n' "$1" "$(envquote "$2")"; } > "$tmp")
  mv "$tmp" "${NX_DIR}/.env"
}

check_nx_opt() {
  local key="${1%%=*}" value="${1#*=}"
  [[ "$1" == *=* ]] || die "--opt takes KEY=VALUE"
  [[ "$value" != *$'\n'* ]] || die "${key} must be a single line"
  case "$key" in
    port) [[ "$value" =~ ^[1-9][0-9]{0,4}$ && "$value" -le 65535 ]] || die "port must be 1-65535" ;;
    path) [[ "$value" =~ ^/?[A-Za-z0-9_-]{0,64}/?$ ]] || die "path may hold letters, digits, - and _" ;;
    admin_password) [[ -z "$value" || ${#value} -ge 10 ]] || die "admin_password needs at least 10 characters" ;;
    *) die "unknown --opt ${key} (port, path, admin_password)" ;;
  esac
}

nx_install() {
  local kv installed="" port app="${NX_DIR}/app" new="${NX_DIR}/app.new" asset bundle got

  # Everything that can be wrong with the request or the release is found
  # before the running addon is touched.
  [[ -z "$ADMIN_USER" && -z "$DOMAIN" ]] || die "--user and --domain are for the standalone panel"
  [[ -z "$PORT" ]] || NX_OPTS+=("port=${PORT}")
  [[ -z "$URL_PATH" ]] || NX_OPTS+=("path=${URL_PATH}")
  for kv in ${NX_OPTS[@]+"${NX_OPTS[@]}"}; do check_nx_opt "$kv"; done
  [[ "${PANEL_URL}${CLAIM_CODE}" != *$'\n'* ]] || die "--panel-url and --claim-code must be single lines"
  [[ ! -f "${NX_DIR}/.method" ]] || installed="$(cat "${NX_DIR}/.method")"
  if [[ "$METHOD_GIVEN" -eq 0 && -n "$installed" ]]; then METHOD="$installed"; fi
  [[ -z "$installed" || "$installed" == "$METHOD" ]] ||
    die "the addon's data is from --method ${installed}; use that, or remove it first with --uninstall --purge"
  if [[ "$METHOD" == docker ]]; then
    docker compose version >/dev/null 2>&1 || die "Docker with the compose plugin is not installed; use --method script"
  fi

  download_with_fallback "SHA256SUMS" "${TMP_DIR}/SHA256SUMS" || die "could not download release v${VERSION}"
  mkdir -p "$NX_DIR"
  if [[ "$METHOD" == script ]]; then
    asset="jafar-addon-linux-${ARCH}"
    bundle="jafar-bundle-v${VERSION}-linux-${ARCH}.tar.gz"
    if [[ -n "$BINARY_FILE" ]]; then
      [[ -f "$BINARY_FILE" ]] || die "no such file: ${BINARY_FILE}"
      cp "$BINARY_FILE" "${TMP_DIR}/${asset}"
    else
      download_with_fallback "$asset" "${TMP_DIR}/${asset}" || die "could not download ${asset}"
    fi
    if [[ -n "$SHA256" ]]; then
      got="$(sha256sum "${TMP_DIR}/${asset}" | cut -d' ' -f1)"
      [[ "$got" == "${SHA256,,}" ]] || die "SHA-256 mismatch for the addon binary: expected ${SHA256}, got ${got}"
    else
      verify_sha256 "${TMP_DIR}/${asset}" "${TMP_DIR}/SHA256SUMS" "$asset"
    fi
    # The web UI, probes, SNI list and ASN table of the same release.
    download_with_fallback "$bundle" "${TMP_DIR}/${bundle}" || die "could not download ${bundle}"
    verify_sha256 "${TMP_DIR}/${bundle}" "${TMP_DIR}/SHA256SUMS" "$bundle"
    rm -rf "${NX_DIR:?}/app.new"
    mkdir -p "$new"
    tar -xzf "${TMP_DIR}/${bundle}" -C "$new" --no-same-owner
    (cd "$new" && sha256sum --quiet -c SHA256SUMS) || die "${bundle} is damaged"
    rm -f "${new:?}/bin/jafar-server" "${new:?}/install.sh" "${new:?}/SHA256SUMS"
    install -m 0755 "${TMP_DIR}/${asset}" "${new}/jafar-addon"
    chmod 0755 "$new" "${new}"/probes/sni-probe-linux-*
    got="$("${new}/jafar-addon" --version)" || die "the addon binary does not run on this host"
    [[ "$got" == "jafar-addon v${VERSION}" ]] || die "the binary is ${got}, not v${VERSION}"
  else
    download_with_fallback "compose.yml" "${TMP_DIR}/compose.yml" || die "could not download compose.yml"
    verify_sha256 "${TMP_DIR}/compose.yml" "${TMP_DIR}/SHA256SUMS" "compose.yml"
    install -m 0644 "${TMP_DIR}/compose.yml" "${NX_DIR}/compose.yml"
  fi

  echo "$METHOD" > "${NX_DIR}/.method"
  for kv in ${NX_OPTS[@]+"${NX_OPTS[@]}"}; do
    setenv "NX_OPT_$(printf '%s' "${kv%%=*}" | tr '[:lower:]' '[:upper:]')" "${kv#*=}"
  done
  grep -q '^NX_OPT_PORT=' "${NX_DIR}/.env" 2>/dev/null || setenv NX_OPT_PORT 34822
  grep -q '^NX_OPT_PATH=' "${NX_DIR}/.env" || setenv NX_OPT_PATH "$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
  [[ -z "$PANEL_URL" ]] || setenv NX_PANEL_URL "$PANEL_URL"
  [[ -z "$CLAIM_CODE" ]] || setenv NX_CLAIM_CODE "$CLAIM_CODE"
  setenv NX_ADDON_VERSION "$VERSION"

  if [[ "$METHOD" == script ]]; then
    ensure_user
    install -d -m 0700 -o "$SYS_USER" -g "$SYS_USER" "${NX_DIR}/data"
    rm -rf "${NX_DIR:?}/app"
    mv "$new" "$app"
    cat > "$NX_UNIT_FILE" <<EOF
[Unit]
Description=NX addon Jafar
After=network-online.target
Wants=network-online.target

[Service]
User=${SYS_USER}
Group=${SYS_USER}
EnvironmentFile=${NX_DIR}/.env
WorkingDirectory=${NX_DIR}/data
ExecStart=${app}/jafar-addon --data-dir ${NX_DIR}/data --web-dir ${app}/web --probes-dir ${app}/probes --sni-db ${app}/sni-db.json --asn-db ${app}/ip2asn-v4-u32.tsv.gz
Restart=always
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=${NX_DIR}/data
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable "$NX_UNIT" >/dev/null 2>&1
    systemctl restart "$NX_UNIT"
  else
    nx_compose pull
    nx_compose up -d
  fi

  port="$(sed -n "s/^NX_OPT_PORT=['\"]\([0-9]*\).*/\1/p" "${NX_DIR}/.env")"
  for _ in $(seq 30); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${port}/health" >/dev/null 2>&1; then
      echo "Jafar addon v${VERSION} is running (${METHOD}) on port ${port}."
      echo "Its answers are in ${NX_DIR}/.env. If no admin password was given, the first start wrote one to its log."
      return 0
    fi
    sleep 1
  done
  echo "install: the addon did not answer on port ${port}. Its last log lines:" >&2
  if [[ "$METHOD" == script ]]; then journalctl -u "$NX_UNIT" -n 20 --no-pager >&2; else nx_compose logs --tail 20 >&2; fi
  return 1
}

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR:?}" "${NX_DIR:?}/app.new"' EXIT

if [[ "$NX_MODE" -eq 1 ]]; then
  nx_install
  exit 0
fi

if [[ -e "$OLD_SVC_FILE" ]] && ! old_service_is_ours; then
  echo "Jafar is already installed here by the Hashem panel and uses the same data. Remove it in Hashem first." >&2
  exit 1
fi

ensure_user
mkdir -p "$OPT_DIR" "$OPT_DIR/web" "$DATA_DIR"

IS_UPGRADE=0
if [[ -f "${DATA_DIR}/config.json" ]]; then
  IS_UPGRADE=1
fi

if [[ -n "$BINARY_FILE" ]]; then
  if [[ ! -f "$BINARY_FILE" ]]; then
    echo "Offline file not found: $BINARY_FILE" >&2
    exit 1
  fi
  if [[ "$BINARY_FILE" == *.tar.gz || "$BINARY_FILE" == *.tgz ]]; then
    tar -xzf "$BINARY_FILE" -C "$OPT_DIR"
    [[ -f "${OPT_DIR}/bin/jafar-server" ]] && install -m 0755 "${OPT_DIR}/bin/jafar-server" "${OPT_DIR}/jafar-server"
  else
    install -m 0755 "$BINARY_FILE" "${OPT_DIR}/jafar-server"
  fi
else
  download_with_fallback "SHA256SUMS" "${TMP_DIR}/SHA256SUMS"
  if download_with_fallback "$ASSET_BUNDLE" "${TMP_DIR}/${ASSET_BUNDLE}" 2>/dev/null; then
    verify_sha256 "${TMP_DIR}/${ASSET_BUNDLE}" "${TMP_DIR}/SHA256SUMS" "$ASSET_BUNDLE"
    tar -xzf "${TMP_DIR}/${ASSET_BUNDLE}" -C "$OPT_DIR"
    [[ -f "${OPT_DIR}/bin/jafar-server" ]] && install -m 0755 "${OPT_DIR}/bin/jafar-server" "${OPT_DIR}/jafar-server"
  else
    download_with_fallback "$ASSET_BIN" "${TMP_DIR}/${ASSET_BIN}"
    verify_sha256 "${TMP_DIR}/${ASSET_BIN}" "${TMP_DIR}/SHA256SUMS" "$ASSET_BIN"
    install -m 0755 "${TMP_DIR}/${ASSET_BIN}" "${OPT_DIR}/jafar-server"
  fi
fi

chmod 0755 "${OPT_DIR}/jafar-server"
# Probes, SNI database and ASN table ship in the bundle (used by the scanner).
chmod 0755 "${OPT_DIR}"/probes/sni-probe-linux-* 2>/dev/null || true
rm -f "${OPT_DIR}/bin/jafar-probe" "${OPT_DIR}/jafar-probe"

# Ensure a fallback index.html exists if web assets weren't bundled
if [[ ! -f "${OPT_DIR}/web/index.html" ]]; then
  cat > "${OPT_DIR}/web/index.html" <<HTML
<!doctype html><html><head><meta charset="utf-8"><title>Jafar</title></head>
<body style="background:#0B0C0E;color:#ECEEF2;font-family:sans-serif;padding:32px">
<h1>Jafar Server v${VERSION}</h1><p>Signed in. Upload or bundle web UI into /opt/jafar/web.</p>
</body></html>
HTML
fi

GEN_PASS=""
if [[ "$IS_UPGRADE" -eq 0 ]]; then
  if [[ -z "$PORT" ]]; then
    PORT="$(shuf -i 20000-59999 -n 1 2>/dev/null || echo $((20000 + RANDOM)))"
  fi
  if [[ -z "$URL_PATH" ]]; then
    URL_PATH="$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
  fi
  GEN_PASS="$(od -An -N10 -tx1 /dev/urandom | tr -d ' \n')"
  "${OPT_DIR}/jafar-server" init-auth \
    --data-dir "$DATA_DIR" \
    --user "${ADMIN_USER:-admin}" \
    --password "$GEN_PASS" \
    --port "$PORT" \
    --path "$URL_PATH" \
    --domain "$DOMAIN"
else
  [[ -n "$PORT" ]] && "${OPT_DIR}/jafar-server" set-config --data-dir "$DATA_DIR" --key port --value "$PORT"
  [[ -n "$URL_PATH" ]] && "${OPT_DIR}/jafar-server" set-config --data-dir "$DATA_DIR" --key path --value "$URL_PATH"
  [[ -n "$DOMAIN" ]] && "${OPT_DIR}/jafar-server" set-config --data-dir "$DATA_DIR" --key domain --value "$DOMAIN"
  [[ -n "$ADMIN_USER" ]] && "${OPT_DIR}/jafar-server" set-config --data-dir "$DATA_DIR" --key user --value "$ADMIN_USER"
fi

chown -R "${SYS_USER}:${SYS_USER}" "$OPT_DIR" "$DATA_DIR"
chmod 0700 "$DATA_DIR"

# Write hardened systemd unit running as non-root user jafar
cat > "$SVC_FILE" <<EOF
[Unit]
Description=Jafar SNI Scanner Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SYS_USER}
Group=${SYS_USER}
ExecStart=${OPT_DIR}/jafar-server --web-dir ${OPT_DIR}/web --data-dir ${DATA_DIR}
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=${DATA_DIR}
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF

# Install /usr/local/bin/jafar CLI
cat > "$CLI_BIN" <<'CLI'
#!/usr/bin/env bash
set -euo pipefail
OPT_DIR="/opt/jafar"
DATA_DIR="/var/opt/jafar"
CFG="${DATA_DIR}/config.json"

read_cfg() {
  local key="$1"
  python3 -c "import json,sys; d=json.load(open('${CFG}')); print(d.get('${key}',''))" 2>/dev/null \
    || sed -n "s/.*\"${key}\":[ ]*\"\{0,1\}\([^\",}]*\).*/\1/p" "$CFG" | head -n1
}

detect_ip() {
  local ip
  ip="$(curl -4 -fsS --max-time 3 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
  echo "${ip:-127.0.0.1}"
}

cmd="${1:-help}"
shift || true

case "$cmd" in
  status)
    "${OPT_DIR}/jafar-server" --version
    systemctl status jafar-panel.service --no-pager || true
    ;;
  url)
    port="$(read_cfg port)"
    path="$(read_cfg base_path)"
    dom="$(read_cfg domain)"
    host="${dom:-$(detect_ip)}"
    echo "https://${host}:${port}/${path}/"
    ;;
  reset-password)
    read -rsp "New password (min 8 chars): " pw; echo
    "${OPT_DIR}/jafar-server" reset-password --data-dir "$DATA_DIR" --password "$pw"
    chown jafar:jafar "${CFG}"
    systemctl restart jafar-panel.service
    ;;
  set)
    key="${1:-}"
    val="${2:-}"
    if [[ -z "$key" || -z "$val" ]]; then
      echo "Usage: jafar set port|path|user|domain <value>" >&2
      exit 1
    fi
    "${OPT_DIR}/jafar-server" set-config --data-dir "$DATA_DIR" --key "$key" --value "$val"
    chown jafar:jafar "${CFG}"
    systemctl restart jafar-panel.service
    ;;
  update)
    bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh) "$@"
    ;;
  logs)
    journalctl -u jafar-panel.service -f "$@"
    ;;
  uninstall)
    bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh) --uninstall --standalone "$@"
    ;;
  *)
    cat <<'USAGE'
jafar status            Service state and version
jafar url               Print the panel address again
jafar reset-password    Set a new password
jafar set port|path|user <value>
jafar update            Update to the latest release
jafar logs              Follow the service log
jafar uninstall [--purge]  Remove Jafar
USAGE
    ;;
esac
CLI
chmod 0755 "$CLI_BIN"

if command -v systemctl >/dev/null 2>&1; then
  remove_old_service
  systemctl daemon-reload
  systemctl enable "$SVC"
  systemctl restart "$SVC" # an upgrade must replace the running version
  sleep 1
fi

HOST_DISPLAY="${DOMAIN:-$(sed -n 's/.*"domain":[ ]*"\([^"]*\)".*/\1/p' "${DATA_DIR}/config.json" | head -n1)}"
if [[ -z "$HOST_DISPLAY" ]]; then
  HOST_DISPLAY="$(hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
fi
FINAL_PORT="${PORT:-$(sed -n 's/.*"port":[ ]*\([0-9]*\).*/\1/p' "${DATA_DIR}/config.json" | head -n1)}"
FINAL_PATH="${URL_PATH:-$(sed -n 's/.*"base_path":[ ]*"\([^"]*\)".*/\1/p' "${DATA_DIR}/config.json" | head -n1)}"
FINAL_USER="${ADMIN_USER:-$(sed -n 's/.*"username":[ ]*"\([^"]*\)".*/\1/p' "${DATA_DIR}/config.json" | head -n1)}"

echo ""
echo "Jafar is running."
echo "URL:      https://${HOST_DISPLAY}:${FINAL_PORT}/${FINAL_PATH}/"
echo "Username: ${FINAL_USER}"
if [[ -n "$GEN_PASS" ]]; then
  echo "Password: ${GEN_PASS}"
else
  echo "Password: (unchanged on upgrade)"
fi
