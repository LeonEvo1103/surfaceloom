#!/usr/bin/env bash
set -euo pipefail

FIXTURE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$FIXTURE_ROOT/../.." && pwd)"
OUTPUT_DIR="${1:-}"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "FATAL: macOS live conformance requires Darwin." >&2
  exit 2
fi

WORK_BUILD="${SURFACELOOM_MACOS_LIVE_BUILD_ROOT:-${TMPDIR:-/tmp}/surfaceloom-macos-live-build}"
STAGE_APP="$(mktemp -d "${TMPDIR:-/tmp}/surfaceloom-macos-live-app.XXXXXX")"
cleanup() {
  rm -rf "$STAGE_APP"
}
trap cleanup EXIT HUP INT TERM
mkdir -p "$WORK_BUILD"

for pkg in core reporter llm-judge test native; do
  PKG_DIR="$REPO_ROOT/packages/$pkg"
  if [ ! -d "$PKG_DIR/node_modules" ]; then
    npm --prefix "$PKG_DIR" ci --ignore-scripts
  fi
  npm --prefix "$PKG_DIR" run build
done

swift build --package-path "$REPO_ROOT" --scratch-path "$WORK_BUILD/host" --product surfaceloom-macos-host -c release
HOST_BIN="$(swift build --package-path "$REPO_ROOT" --scratch-path "$WORK_BUILD/host" -c release --show-bin-path)/surfaceloom-macos-host"

swift build --package-path "$FIXTURE_ROOT" --scratch-path "$WORK_BUILD/fixture" -c release
FIXTURE_BIN="$(swift build --package-path "$FIXTURE_ROOT" --scratch-path "$WORK_BUILD/fixture" -c release --show-bin-path)/SurfaceLoomMacOSFixture"

APP_BUNDLE="$STAGE_APP/SurfaceLoomMacOSFixture.app"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
cp "$FIXTURE_BIN" "$APP_BUNDLE/Contents/MacOS/SurfaceLoomMacOSFixture"
chmod 755 "$APP_BUNDLE/Contents/MacOS/SurfaceLoomMacOSFixture"
cp "$FIXTURE_ROOT/AppBundle/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$FIXTURE_ROOT/fixture-contract.v1.json" "$APP_BUNDLE/Contents/Resources/fixture-contract.v1.json"
/usr/bin/plutil -lint "$APP_BUNDLE/Contents/Info.plist" >/dev/null

if [ -n "$OUTPUT_DIR" ]; then
  node "$FIXTURE_ROOT/scripts/run-live-conformance.mjs" "$HOST_BIN" "$APP_BUNDLE" "$OUTPUT_DIR"
else
  node "$FIXTURE_ROOT/scripts/run-live-conformance.mjs" "$HOST_BIN" "$APP_BUNDLE"
fi
