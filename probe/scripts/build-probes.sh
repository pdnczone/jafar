#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PROBE_DIR="$ROOT_DIR/probe"
OUT_DIR="$ROOT_DIR/src-tauri/resources/probes"
mkdir -p "$OUT_DIR"

cd "$PROBE_DIR"

echo "Building sni-probe for linux/amd64..."
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "$OUT_DIR/sni-probe-linux-amd64" .

echo "Building sni-probe for linux/arm64..."
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o "$OUT_DIR/sni-probe-linux-arm64" .

echo "Building sni-probe for host OS (Local PC mode)..."
HOST_OS="$(go env GOOS)"
HOST_ARCH="$(go env GOARCH)"
LOCAL_EXT=""
if [[ "$HOST_OS" == "windows" ]]; then
  LOCAL_EXT=".exe"
fi
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$OUT_DIR/sni-probe-local${LOCAL_EXT}" .

sha_cmd() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

AMD64_SHA="$(sha_cmd "$OUT_DIR/sni-probe-linux-amd64")"
ARM64_SHA="$(sha_cmd "$OUT_DIR/sni-probe-linux-arm64")"
LOCAL_SHA="$(sha_cmd "$OUT_DIR/sni-probe-local${LOCAL_EXT}")"

cat > "$OUT_DIR/checksums.json" <<EOF
{
  "linux-amd64": "$AMD64_SHA",
  "linux-arm64": "$ARM64_SHA",
  "local": "$LOCAL_SHA",
  "hostOs": "$HOST_OS",
  "hostArch": "$HOST_ARCH"
}
EOF

echo "Probes built & checksummed in $OUT_DIR"
ls -lh "$OUT_DIR"
