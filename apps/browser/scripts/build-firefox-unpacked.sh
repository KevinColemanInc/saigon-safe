#!/usr/bin/env bash

set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd -P)"
BROWSER_ROOT="$(cd "$SCRIPT_ROOT/.." && pwd -P)"
BUILD_DIR="$BROWSER_ROOT/build"

BROWSER=firefox MANIFEST_VERSION=3 NODE_OPTIONS="--max-old-space-size=8192" webpack "$@"

MANIFEST_PATH="$BUILD_DIR/manifest.json"
if [[ ! -f "$MANIFEST_PATH" ]]; then
  echo "Firefox build did not produce manifest.json at:"
  echo "  $MANIFEST_PATH"
  exit 1
fi

echo
echo "Load temporary Firefox add-on manifest from:"
echo "  $MANIFEST_PATH"
