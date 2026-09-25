#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const files = [
  "apps/browser/package.json",
  "apps/browser/src/manifest.json",
  "apps/browser/src/manifest.v3.json",
];
const lockfile = "package-lock.json";
const dryRun = process.argv.includes("--dry-run");

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const versions = files.map((file) => [file, readJson(file).version]);
const lockfileJson = readJson(lockfile);
versions.push([lockfile, lockfileJson.packages?.["apps/browser"]?.version]);

const uniqueVersions = [...new Set(versions.map(([, version]) => version))];
if (uniqueVersions.length !== 1) {
  throw new Error(
    `Browser version files are out of sync: ${versions
      .map(([file, version]) => `${file}=${version}`)
      .join(", ")}`,
  );
}

const currentVersion = uniqueVersions[0];
const match = currentVersion.match(/^(\d+)\.(\d+)\.(\d+)$/);
if (!match) throw new Error(`Unsupported browser version format: ${currentVersion}`);

const nextVersion = `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
if (dryRun) {
  console.log(`Would bump browser version: ${currentVersion} -> ${nextVersion}`);
  process.exit(0);
}

const updates = files.map((file) => {
  const target = path.join(root, file);
  const contents = fs.readFileSync(target, "utf8");
  const updated = contents.replace(
    /("version"\s*:\s*")[^"]+("\s*,?)/,
    `$1${nextVersion}$2`,
  );
  if (updated === contents) throw new Error(`Could not update version in ${file}`);
  return [target, updated];
});

const lockfilePath = path.join(root, lockfile);
const lockfileContents = fs.readFileSync(lockfilePath, "utf8");
const updatedLockfile = lockfileContents.replace(
  /(\"apps\/browser\"\s*:\s*\{\s*\"name\"\s*:\s*\"@bitwarden\/browser\",\s*\"version\"\s*:\s*")[^"]+(")/,
  `$1${nextVersion}$2`,
);
if (updatedLockfile === lockfileContents) throw new Error(`Could not update version in ${lockfile}`);
updates.push([lockfilePath, updatedLockfile]);

for (const [file, contents] of updates) fs.writeFileSync(file, contents);

console.log(`Bumped browser version: ${currentVersion} -> ${nextVersion}`);
