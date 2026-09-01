#!/usr/bin/env node

/**
 * Keep the fork's release branch OSS-only after an upstream merge.
 *
 * This intentionally has a narrow, auditable scope: it removes the upstream
 * commercial source tree, then the existing OSS boundary check rejects any
 * imports or path references that would make the build depend on it.
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const commercialRoots = [path.join(root, "bitwarden_license")];

for (const commercialRoot of commercialRoots) {
  if (fs.existsSync(commercialRoot)) {
    fs.rmSync(commercialRoot, { recursive: true, force: true });
    console.log(`Removed commercial source tree: ${path.relative(root, commercialRoot)}`);
  }
}

console.log("Commercial source sanitization completed.");
