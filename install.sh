#!/usr/bin/env bash
set -euo pipefail

VERSION="${JAFAR_VERSION:-1.0.0}"
REPO="pdnczone/jafar"
GITHUB_BASE="https://github.com/${REPO}/releases/download/v${VERSION}"
MIRROR_BASE="https://pdnczone.com/dl/jafar/v${VERSION}"

OPT_DIR="/opt/jafar"
DATA_DIR="/var/opt/jafar"
SVC_FILE="/etc/systemd/system/jafar.service"
CLI_BIN="/usr/local/bin/jafar"
SYS_USER="jafar"

PORT=""
URL_PATH=""
ADMIN_USER="admin"
DOMAIN=""
BINARY_FILE=""
METHOD="script"
DO_UNINSTALL=0
DO_PURGE=0

usage() {
  cat <<'EOF'
Jafar Linux installer
Usage: install.sh [options]
  --port N             Listen port (default: random 20000-59999)
  --path P             URL base path (default: random 12-char path)
  --user U             Admin username (default: admin)
  --domain DOMAIN      Use Let's Encrypt HTTPS for DOMAIN
  --binary-file FILE   Offline install from a local jafar-server binary or bundle .tar.gz
  --method script|docker  Install method (default: script)
  --uninstall          Remove Jafar service and binary (keeps /var/opt/jafar)
  --purge              With --uninstall, also delete /var/opt/jafar
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --path) URL_PATH="${2#/}"; URL_PATH="${URL_PATH%/}"; shift 2 ;;
    --user) ADMIN_USER="$2"; shift 2 ;;
    --domain) DOMAIN="$2"; shift 2 ;;
    --binary-file) BINARY_FILE="$2"; shift 2 ;;
    --method) METHOD="$2"; shift 2 ;;
    --uninstall) DO_UNINSTALL=1; shift ;;
    --purge) DO_PURGE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

require_root() {
  if [[ "$(id -u)" -ne 0 ]]; then
    echo "Please run as root (e.g. sudo bash install.sh)." >&2
    exit 1
  fi
}

do_uninstall() {
  require_root
  if command -v systemctl >/dev/null 2>&1; then
    systemctl disable --now jafar.service 2>/dev/null || true
  fi
  rm -f "$SVC_FILE" "$CLI_BIN"
  rm -rf "$OPT_DIR"
  if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload 2>/dev/null || true
  fi
  if [[ "$DO_PURGE" -eq 1 ]]; then
    rm -rf "$DATA_DIR"
    userdel "$SYS_USER" 2>/dev/null || true
    echo "Jafar uninstalled and data purged."
  else
    echo "Jafar uninstalled. Data kept in ${DATA_DIR}."
  fi
  exit 0
}

if [[ "$DO_UNINSTALL" -eq 1 ]]; then
  do_uninstall
fi

require_root

if [[ "$METHOD" == "docker" ]]; then
  if ! command -v docker >/dev/null 2>&1; then
    echo "Docker is required for --method docker." >&2
    exit 1
  fi
  mkdir -p "$OPT_DIR" "$DATA_DIR"
  COMPOSE_URL="${GITHUB_BASE}/compose.yml"
  if [[ -f "./deploy/compose.yml" ]]; then
    cp "./deploy/compose.yml" "${OPT_DIR}/compose.yml"
  else
    curl -fsSL "$COMPOSE_URL" -o "${OPT_DIR}/compose.yml" || curl -fsSL "${MIRROR_BASE}/compose.yml" -o "${OPT_DIR}/compose.yml"
  fi
  (cd "$OPT_DIR" && docker compose up -d)
  echo "Jafar Docker stack is running."
  exit 0
fi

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
if ! id -u "$SYS_USER" >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin "$SYS_USER"
fi

mkdir -p "$OPT_DIR" "$OPT_DIR/web" "$DATA_DIR"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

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
    [[ -f "${OPT_DIR}/bin/jafar-probe" ]] && install -m 0755 "${OPT_DIR}/bin/jafar-probe" "${OPT_DIR}/jafar-probe"
  else
    install -m 0755 "$BINARY_FILE" "${OPT_DIR}/jafar-server"
  fi
else
  download_with_fallback "SHA256SUMS" "${TMP_DIR}/SHA256SUMS"
  if download_with_fallback "$ASSET_BUNDLE" "${TMP_DIR}/${ASSET_BUNDLE}" 2>/dev/null; then
    verify_sha256 "${TMP_DIR}/${ASSET_BUNDLE}" "${TMP_DIR}/SHA256SUMS" "$ASSET_BUNDLE"
    tar -xzf "${TMP_DIR}/${ASSET_BUNDLE}" -C "$OPT_DIR"
    [[ -f "${OPT_DIR}/bin/jafar-server" ]] && install -m 0755 "${OPT_DIR}/bin/jafar-server" "${OPT_DIR}/jafar-server"
    [[ -f "${OPT_DIR}/bin/jafar-probe" ]] && install -m 0755 "${OPT_DIR}/bin/jafar-probe" "${OPT_DIR}/jafar-probe"
  else
    download_with_fallback "$ASSET_BIN" "${TMP_DIR}/${ASSET_BIN}"
    verify_sha256 "${TMP_DIR}/${ASSET_BIN}" "${TMP_DIR}/SHA256SUMS" "$ASSET_BIN"
    install -m 0755 "${TMP_DIR}/${ASSET_BIN}" "${OPT_DIR}/jafar-server"
  fi
fi

chmod 0755 "${OPT_DIR}/jafar-server"

# Ensure a fallback index.html exists if web assets weren't bundled
if [[ ! -f "${OPT_DIR}/web/index.html" ]]; then
  cat > "${OPT_DIR}/web/index.html" <<'HTML'
<!doctype html><html><head><meta charset="utf-8"><title>Jafar</title></head>
<body style="background:#0B0C0E;color:#ECEEF2;font-family:sans-serif;padding:32px">
<h1>Jafar Server v1.0.0</h1><p>Signed in. Upload or bundle web UI into /opt/jafar/web.</p>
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
    --user "$ADMIN_USER" \
    --password "$GEN_PASS" \
    --port "$PORT" \
    --path "$URL_PATH" \
    --domain "$DOMAIN"
else
  [[ -n "$PORT" ]] && "${OPT_DIR}/jafar-server" set-config --data-dir "$DATA_DIR" --key port --value "$PORT"
  [[ -n "$URL_PATH" ]] && "${OPT_DIR}/jafar-server" set-config --data-dir "$DATA_DIR" --key path --value "$URL_PATH"
  [[ -n "$DOMAIN" ]] && "${OPT_DIR}/jafar-server" set-config --data-dir "$DATA_DIR" --key domain --value "$DOMAIN"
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
    systemctl status jafar.service --no-pager || true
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
    systemctl restart jafar.service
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
    systemctl restart jafar.service
    ;;
  update)
    bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh) "$@"
    ;;
  logs)
    journalctl -u jafar.service -f "$@"
    ;;
  uninstall)
    bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh) --uninstall "$@"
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
  systemctl daemon-reload
  systemctl enable --now jafar.service
  sleep 1
fi

HOST_DISPLAY="${DOMAIN}"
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
