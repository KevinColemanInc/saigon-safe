#!/usr/bin/env bash

####
# Compress the build directory into a zip file.
####

set -euo pipefail

trap 'status=$?; echo "ERROR: Failed to compress Firefox/browser build at line ${LINENO}: ${BASH_COMMAND}" >&2; exit "$status"' ERR

if [ "$#" -ne 1 ]; then
  echo "ERROR: Expected one output filename, got $#" >&2
  exit 2
fi

FILENAME="$1"

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd -P)"
BUILD_DIR="$SCRIPT_ROOT/../build"

if [ ! -d "$BUILD_DIR" ]; then
  echo "ERROR: Build directory does not exist: $BUILD_DIR" >&2
  exit 1
fi

cd "$BUILD_DIR"

# Create dist directory if it doesn't exist
DIST_DIR="$SCRIPT_ROOT/../dist"
mkdir -p "$DIST_DIR"

# Remove existing dist zip file
DIST_PATH="$DIST_DIR/$FILENAME"
rm -f "$DIST_PATH"

# Compress build directory without printing every archive member.
zip -rq "$DIST_PATH" ./
echo "Created archive: $(cd "$(dirname "$DIST_PATH")" && pwd -P)/$(basename "$DIST_PATH")"
