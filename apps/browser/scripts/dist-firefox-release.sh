#!/usr/bin/env bash

set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd -P)"
BROWSER_ROOT="$(cd "$SCRIPT_ROOT/.." && pwd -P)"
DIST_PATH="$BROWSER_ROOT/dist/dist-firefox.zip"

npm run build:prod:firefox
mkdir -p "$BROWSER_ROOT/dist"
"$SCRIPT_ROOT/compress.sh" dist-firefox.zip

echo
echo "Firefox release artifact:"
echo "  $DIST_PATH"
