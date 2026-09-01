#!/usr/bin/env node

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const notesPath = path.join(root, "apps/browser/release-notes.md");
const version = JSON.parse(
  fs.readFileSync(path.join(root, "apps/browser/package.json"), "utf8"),
).version;
const base = process.env.CHANGELOG_BASE_SHA || "HEAD~1";

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`Unsupported browser version: ${version}`);
}

let commits = "";
try {
  commits = execFileSync("git", ["log", "--format=%s", `${base}..HEAD`], {
    cwd: root,
    encoding: "utf8",
  }).trim();
} catch (error) {
  throw new Error(`Unable to read merge changes from ${base}: ${error.message}`);
}

const changes = commits
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean)
  .filter((line) => !/^merge\b/i.test(line))
  .slice(0, 30);

const summary = changes.length
  ? changes.map((change) => `- ${change}`).join("\n")
  : "- Upstream changes merged and validated by the release pipeline.";
const heading = `## ${version}`;
const existing = fs.existsSync(notesPath)
  ? fs.readFileSync(notesPath, "utf8")
  : "# Browser Extension Release Notes\n\n";

if (existing.includes(heading)) {
  console.log(`Release notes already contain ${heading}; leaving them unchanged.`);
  process.exit(0);
}

const section = `${heading}\n\nChanges merged from upstream:\n\n${summary}\n\n`;
const marker = "# Browser Extension Release Notes\n\n";
const next = existing.startsWith(marker)
  ? existing.replace(marker, `${marker}${section}`)
  : `${section}${existing}`;
fs.writeFileSync(notesPath, next);
console.log(`Updated ${path.relative(root, notesPath)} for ${version}.`);
