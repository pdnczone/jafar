#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${1:-0.0.1}"
OUT_DIR="${OUT_DIR:-$ROOT_DIR/dist-bundles}"
mkdir -p "$OUT_DIR"

echo "== Building Jafar web UI (dist-web) =="
(cd "$ROOT_DIR" && npm run build:web)

sha_cmd() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

build_arch() {
  local ARCH="$1"
  local STAGE
  STAGE="$(mktemp -d)"
  trap 'rm -rf "$STAGE"' RETURN

  mkdir -p "$STAGE/bin" "$STAGE/web"
  cp -R "$ROOT_DIR/dist-web/." "$STAGE/web/"

  echo "== Building jafar-server (linux/$ARCH) =="
  (cd "$ROOT_DIR/core" && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" go build -trimpath -ldflags="-s -w" -o "$STAGE/bin/jafar-server" ./cmd/jafar-server)

  echo "== Building jafar-probe (linux/$ARCH) =="
  (cd "$ROOT_DIR/probe" && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" go build -trimpath -ldflags="-s -w" -o "$STAGE/bin/jafar-probe" .)

  cat > "$STAGE/install.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
PORT=34821
DATA_DIR="/var/opt/jafar"
INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --data-dir) DATA_DIR="$2"; shift 2 ;;
    --yes) shift ;;
    *) shift ;;
  esac
done
mkdir -p "$DATA_DIR"
chmod 0700 "$DATA_DIR"
chmod 0755 "$INSTALL_DIR/bin/jafar-server" "$INSTALL_DIR/bin/jafar-probe"
if [[ ! -f "$INSTALL_DIR/credentials.txt" ]]; then
  PASS="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  printf 'port=%s\npassword=%s\n' "$PORT" "$PASS" > "$INSTALL_DIR/credentials.txt"
  chmod 0600 "$INSTALL_DIR/credentials.txt"
fi
cat > /etc/systemd/system/jafar.service <<UNIT
[Unit]
Description=Jafar SNI Scanner
After=network-online.target

[Service]
Type=simple
ExecStart=${INSTALL_DIR}/bin/jafar-server --port ${PORT} --web-dir ${INSTALL_DIR}/web --data-dir ${DATA_DIR} --issuer-pub ${INSTALL_DIR}/hashem-issuer.pub
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now jafar.service
EOF
  chmod 0755 "$STAGE/install.sh"

  (cd "$STAGE" && {
    printf '%s  bin/jafar-server\n' "$(sha_cmd bin/jafar-server)"
    printf '%s  bin/jafar-probe\n' "$(sha_cmd bin/jafar-probe)"
    printf '%s  install.sh\n' "$(sha_cmd install.sh)"
  } > SHA256SUMS)

  local TARBALL="$OUT_DIR/jafar-bundle-v${VERSION}-linux-${ARCH}.tar.gz"
  tar -C "$STAGE" -czf "$TARBALL" bin web install.sh SHA256SUMS
  local HASH
  HASH="$(sha_cmd "$TARBALL")"
  echo "BUILT: $TARBALL"
  echo "SHA256 (linux/$ARCH): $HASH"
}

build_arch amd64
build_arch arm64
ls -lh "$OUT_DIR"/jafar-bundle-v"${VERSION}"-linux-*.tar.gz
