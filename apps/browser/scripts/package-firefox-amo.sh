#!/usr/bin/env bash

####
# Build the Firefox extension package for AMO and assemble its rebuildable source package.
# Prints the uncompressed and compressed output locations for both artifacts.
####

set -euo pipefail

trap 'status=$?; echo "ERROR: Firefox AMO packaging failed at line ${LINENO}: ${BASH_COMMAND}" >&2; exit "$status"' ERR

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd)"
BROWSER_ROOT="$(cd "$SCRIPT_ROOT/.." && pwd)"
REPO_ROOT="$(cd "$BROWSER_ROOT/../.." && pwd)"

read_browser_version() {
  node - "$BROWSER_ROOT/package.json" "$BROWSER_ROOT/src/manifest.json" "$BROWSER_ROOT/src/manifest.v3.json" <<'NODE'
const fs = require("fs");

const [packagePath, manifestPath, manifestV3Path] = process.argv.slice(2);
const files = [packagePath, manifestPath, manifestV3Path];

const readJson = (path) => JSON.parse(fs.readFileSync(path, "utf8"));

const packageJson = readJson(packagePath);
const manifestJson = readJson(manifestPath);
const manifestV3Json = readJson(manifestV3Path);
const currentVersions = new Map(
  files.map((path, index) => [
    path,
    [packageJson, manifestJson, manifestV3Json][index].version,
  ]),
);
const uniqueVersions = [...new Set(currentVersions.values())];

if (uniqueVersions.length !== 1) {
  throw new Error(
    `Browser version files are out of sync: ${[...currentVersions.entries()]
      .map(([path, version]) => `${path}=${version}`)
      .join(", ")}`,
  );
}

const version = uniqueVersions[0];
const versionMatch = version.match(/^(\d+)\.(\d+)\.(\d+)$/);

if (versionMatch == null) {
  throw new Error(`Unsupported browser version format: ${version}`);
}

process.stdout.write(version);
NODE
}

BROWSER_VERSION="$(read_browser_version)"
BUILD_DIR="$BROWSER_ROOT/build"
DIST_DIR="$BROWSER_ROOT/dist"
DIST_BUILD_DIR="$DIST_DIR/dist-firefox"
EXTENSION_ZIP="$DIST_DIR/dist-firefox.zip"
SOURCE_DIR="$DIST_DIR/firefox-amo-source-$BROWSER_VERSION"
SOURCE_ZIP="$DIST_DIR/firefox-amo-source-$BROWSER_VERSION.zip"
MAX_AMO_SOURCE_SIZE_BYTES=$((200 * 1024 * 1024))

cleanup_previous_artifacts() {
  rm -rf \
    "$BUILD_DIR" \
    "$DIST_BUILD_DIR" \
    "$EXTENSION_ZIP" \
    "$DIST_DIR"/firefox-amo-source-* \
    "$DIST_DIR"/firefox-amo-source-*.zip
}

mkdir -p "$DIST_DIR"
cleanup_previous_artifacts

echo "Packaging Firefox $BROWSER_VERSION for AMO"
echo "[1/4] Building Firefox extension..."
(cd "$BROWSER_ROOT" && npm run build:prod:firefox)

echo "[2/4] Compressing Firefox extension..."
(cd "$BROWSER_ROOT" && ./scripts/compress.sh "$(basename "$EXTENSION_ZIP")")

echo "[3/4] Preparing AMO source package..."
mkdir -p "$SOURCE_DIR"

# AMO reviewers need source, not compiled native artifacts. The desktop Rust target
# directory alone makes the source archive exceed AMO's 200 MiB upload limit.
rsync -a \
  --exclude node_modules \
  --exclude build \
  --exclude dist \
  --exclude .git \
  --exclude .DS_Store \
  --exclude .env \
  --exclude .env.* \
  --exclude .nx \
  --exclude coverage \
  --exclude target \
  "$REPO_ROOT/" \
  "$SOURCE_DIR/source/"

cat > "$SOURCE_DIR/SOURCE_PACKAGE.md" <<EOF
# Firefox AMO Source Build Instructions

This archive is structured in two parts:
- This file is at the archive root for AMO reviewers.
- The complete workspace source tree used to produce the submitted extension is under \`source/\`.

## Operating system / build environment
Tested with:
- Node.js 24.17.0
- npm 11.x

This repository pins Node with \`.nvmrc\` (\`v24.17.0\`) and declares:
- node: \`>=24.17.0\`
- npm: \`~11\`

## Install requirements
1. Install Node.js 24.17.0
2. Install npm 11.x
3. From the \`source/\` directory, install dependencies:

\`\`\`bash
cd source
npm ci
\`\`\`

## Build script
The Firefox build scripts are defined in:
- \`source/apps/browser/package.json\`

## Build the Firefox extension
From the extracted archive root:

\`\`\`bash
cd source
npm --prefix apps/browser run build:prod:firefox
\`\`\`

## Build the Firefox upload archive
From the extracted archive root:

\`\`\`bash
cd source
npm --prefix apps/browser run dist:firefox
\`\`\`

## Expected output
The compiled extension directory is created at:

\`\`\`text
source/apps/browser/build/
\`\`\`

The Firefox upload archive is created at:

\`\`\`text
source/apps/browser/dist/dist-firefox.zip
\`\`\`

## Upload the correct files to AMO
- Upload \`apps/browser/dist/dist-firefox.zip\` as the add-on package.
- Upload this archive as the AMO source code attachment. The release script does both automatically.

## Notes
- The Firefox manifest source is in \`source/apps/browser/src/manifest.v3.json\`
- The project uses webpack for bundling
- Source files are included in this package in untranspiled form
EOF

echo "[4/4] Compressing AMO source package..."
(
  cd "$SOURCE_DIR"
  zip -rq "$SOURCE_ZIP" .
)

SOURCE_ZIP_SIZE_BYTES="$(wc -c < "$SOURCE_ZIP" | tr -d ' ')"
if (( SOURCE_ZIP_SIZE_BYTES > MAX_AMO_SOURCE_SIZE_BYTES )); then
  echo "Firefox AMO source archive exceeds the 200 MiB upload limit:" >&2
  echo "  $SOURCE_ZIP ($(awk -v bytes="$SOURCE_ZIP_SIZE_BYTES" 'BEGIN { printf "%.1f MiB", bytes / 1024 / 1024 }'))" >&2
  exit 1
fi

echo
echo "Firefox AMO artifacts:"
echo "  Extension directory: $BUILD_DIR"
echo "  Extension zip:       $EXTENSION_ZIP"
echo "  Source directory:    $SOURCE_DIR"
echo "  Source zip:          $SOURCE_ZIP"
echo
echo "Upload to AMO:"
echo "  Main add-on file:    $EXTENSION_ZIP"
echo "  Source code file:    $SOURCE_ZIP"
