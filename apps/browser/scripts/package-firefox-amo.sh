#!/usr/bin/env bash

####
# Build the Firefox extension package for AMO and assemble a matching source package.
# Prints the uncompressed and compressed output locations for both artifacts.
####

set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd)"
BROWSER_ROOT="$(cd "$SCRIPT_ROOT/.." && pwd)"
REPO_ROOT="$(cd "$BROWSER_ROOT/../.." && pwd)"

increment_browser_version() {
  node - "$REPO_ROOT/package-lock.json" "$BROWSER_ROOT/package.json" "$BROWSER_ROOT/src/manifest.json" "$BROWSER_ROOT/src/manifest.v3.json" <<'NODE'
const fs = require("fs");

const [lockPath, packagePath, manifestPath, manifestV3Path] = process.argv.slice(2);
const files = [packagePath, manifestPath, manifestV3Path];

const readJson = (path) => JSON.parse(fs.readFileSync(path, "utf8"));
const writeJson = (path, contents) => {
  fs.writeFileSync(path, `${JSON.stringify(contents, null, 2)}\n`);
};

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

const currentVersion = uniqueVersions[0];
const versionMatch = currentVersion.match(/^(\d+)\.(\d+)\.(\d+)$/);

if (versionMatch == null) {
  throw new Error(`Unsupported browser version format: ${currentVersion}`);
}

const nextVersion = `${versionMatch[1]}.${versionMatch[2]}.${Number(versionMatch[3]) + 1}`;

packageJson.version = nextVersion;
manifestJson.version = nextVersion;
manifestV3Json.version = nextVersion;

writeJson(packagePath, packageJson);
writeJson(manifestPath, manifestJson);
writeJson(manifestV3Path, manifestV3Json);

const packageLockJson = readJson(lockPath);
if (packageLockJson.packages?.["apps/browser"] != null) {
  packageLockJson.packages["apps/browser"].version = nextVersion;
  writeJson(lockPath, packageLockJson);
}

process.stdout.write(nextVersion);
NODE
}

BROWSER_VERSION="$(increment_browser_version)"
BUILD_DIR="$BROWSER_ROOT/build"
DIST_DIR="$BROWSER_ROOT/dist"
DIST_BUILD_DIR="$DIST_DIR/dist-firefox"
EXTENSION_ZIP="$DIST_DIR/dist-firefox.zip"
SOURCE_DIR="$DIST_DIR/firefox-amo-source-$BROWSER_VERSION"
SOURCE_ZIP="$DIST_DIR/firefox-amo-source-$BROWSER_VERSION.zip"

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

echo "Bumped browser version for AMO to $BROWSER_VERSION"
echo "Building Firefox extension for AMO..."
(cd "$BROWSER_ROOT" && npm run build:prod:firefox)

echo "Compressing Firefox extension..."
(cd "$BROWSER_ROOT" && ./scripts/compress.sh "$(basename "$EXTENSION_ZIP")")

echo "Preparing AMO source package..."
mkdir -p "$SOURCE_DIR"
mkdir -p "$SOURCE_DIR/source/apps/browser" "$SOURCE_DIR/source/libs"

rsync -a \
  "$BUILD_DIR/" \
  "$SOURCE_DIR/"

rsync -a \
  --exclude node_modules \
  --exclude build \
  --exclude dist \
  --exclude .git \
  --exclude .DS_Store \
  --exclude scripts/update-manifest-dev.sh \
  "$BROWSER_ROOT/" \
  "$SOURCE_DIR/source/apps/browser/"

rsync -a \
  --exclude node_modules \
  --exclude dist \
  --exclude .git \
  --exclude .DS_Store \
  "$REPO_ROOT/libs/" \
  "$SOURCE_DIR/source/libs/"

cp "$REPO_ROOT/package.json" "$SOURCE_DIR/source/"
cp "$REPO_ROOT/package-lock.json" "$SOURCE_DIR/source/"
cp "$REPO_ROOT/tsconfig.base.json" "$SOURCE_DIR/source/"
cp "$REPO_ROOT/babel.config.json" "$SOURCE_DIR/source/"
cp "$REPO_ROOT/.nvmrc" "$SOURCE_DIR/source/"

cat > "$SOURCE_DIR/SOURCE_PACKAGE.md" <<EOF
# Firefox AMO Source Build Instructions

This archive is structured in two parts:
- The built Firefox extension package is at the archive root so AMO can validate it directly.
- The full source tree used to produce that package is under \`source/\`.

## Operating system / build environment
Tested with:
- Node.js 22.12.0 or newer
- npm 10.x

This repository pins Node with \`.nvmrc\` (\`v22\`) and declares:
- node: \`>=22.12.0\`
- npm: \`~10\`

## Install requirements
1. Install Node.js 22.12.0 or newer
2. Install npm 10.x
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
- Upload the built extension files at this archive root as the add-on package if AMO requests a manifest-bearing archive.
- Use the contents under \`source/\` for reviewer source inspection and rebuild verification.

## Notes
- The Firefox manifest source is in \`source/apps/browser/src/manifest.v3.json\`
- The project uses webpack for bundling
- Source files are included in this package in untranspiled form
EOF

echo "Compressing AMO source package..."
(
  cd "$SOURCE_DIR"
  zip -rq "$SOURCE_ZIP" .
)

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
