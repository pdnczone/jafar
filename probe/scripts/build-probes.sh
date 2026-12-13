#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PROBE_DIR="$ROOT_DIR/probe"
OUT_DIR="$ROOT_DIR/src-tauri/resources/probes"
mkdir -p "$OUT_DIR"

TARGET_OS="${TARGET_OS:-$(go env GOOS)}"
TARGET_ARCH="${TARGET_ARCH:-$(go env GOARCH)}"

# Remove any previously built local probe binaries so cross-target builds never
# bundle a stale binary from another OS/arch.
rm -f "$OUT_DIR"/sni-probe-local "$OUT_DIR"/sni-probe-local.exe "$OUT_DIR"/checksums.json

cd "$PROBE_DIR"

echo "Building sni-probe for linux/amd64..."
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "$OUT_DIR/sni-probe-linux-amd64" .

echo "Building sni-probe for linux/arm64..."
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o "$OUT_DIR/sni-probe-linux-arm64" .

echo "Building sni-probe-local for target ${TARGET_OS}/${TARGET_ARCH}..."
LOCAL_EXT=""
if [[ "$TARGET_OS" == "windows" ]]; then
  LOCAL_EXT=".exe"
fi
CGO_ENABLED=0 GOOS="$TARGET_OS" GOARCH="$TARGET_ARCH" go build -trimpath -ldflags="-s -w" -o "$OUT_DIR/sni-probe-local${LOCAL_EXT}" .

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
  "targetOs": "$TARGET_OS",
  "targetArch": "$TARGET_ARCH"
}
EOF

echo "Probes built & checksummed in $OUT_DIR (local=${TARGET_OS}/${TARGET_ARCH})"
ls -lh "$OUT_DIR"
