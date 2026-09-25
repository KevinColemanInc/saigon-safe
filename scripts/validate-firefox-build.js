#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const buildDir = path.join(root, "apps/browser/build");
const manifestPath = path.join(buildDir, "manifest.json");
const errors = [];

class JsonParser {
  constructor(text, file) {
    this.text = text;
    this.file = file;
    this.index = 0;
  }

  error(message) {
    const line = this.text.slice(0, this.index).split("\n").length;
    throw new Error(`${this.file}:${line}: ${message}`);
  }

  whitespace() {
    while (/\s/.test(this.text[this.index] || "")) this.index++;
  }

  value() {
    this.whitespace();
    const character = this.text[this.index];
    if (character === "{") return this.object();
    if (character === "[") return this.array();
    if (character === '"') return this.string();
    if (/[-0-9]/.test(character || "")) return this.number();
    for (const literal of ["true", "false", "null"]) {
      if (this.text.startsWith(literal, this.index)) {
        this.index += literal.length;
        return;
      }
    }
    this.error(`unexpected token ${JSON.stringify(character)}`);
  }

  object() {
    this.index++;
    const keys = new Set();
    this.whitespace();
    if (this.text[this.index] === "}") {
      this.index++;
      return;
    }
    while (true) {
      this.whitespace();
      if (this.text[this.index] !== '"') this.error("object key must be a string");
      const key = this.string();
      if (keys.has(key)) this.error(`duplicate key ${JSON.stringify(key)}`);
      keys.add(key);
      this.whitespace();
      if (this.text[this.index++] !== ":") this.error("expected ':' after object key");
      this.value();
      this.whitespace();
      const separator = this.text[this.index++];
      if (separator === "}") return;
      if (separator !== ",") this.error("expected ',' or '}'");
    }
  }

  array() {
    this.index++;
    this.whitespace();
    if (this.text[this.index] === "]") {
      this.index++;
      return;
    }
    while (true) {
      this.value();
      this.whitespace();
      const separator = this.text[this.index++];
      if (separator === "]") return;
      if (separator !== ",") this.error("expected ',' or ']'");
    }
  }

  string() {
    const start = this.index++;
    while (this.index < this.text.length) {
      const character = this.text[this.index++];
      if (character === "\\") {
        if (this.index >= this.text.length) this.error("unterminated escape sequence");
        this.index++;
      } else if (character === '"') {
        try {
          return JSON.parse(this.text.slice(start, this.index));
        } catch {
          this.error("invalid string");
        }
      } else if (character === "\n" || character === "\r") {
        this.error("unescaped newline in string");
      }
    }
    this.error("unterminated string");
  }

  number() {
    const match = this.text.slice(this.index).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (!match) this.error("invalid number");
    this.index += match[0].length;
  }

  parse() {
    this.value();
    this.whitespace();
    if (this.index !== this.text.length) this.error("unexpected content after JSON value");
  }
}

function jsonFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...jsonFiles(filePath));
    else if (entry.isFile() && entry.name.endsWith(".json")) files.push(filePath);
  }
  return files;
}

if (!fs.existsSync(buildDir)) errors.push(`Firefox build directory does not exist: ${buildDir}`);
if (!fs.existsSync(manifestPath)) errors.push(`Firefox manifest does not exist: ${manifestPath}`);

if (errors.length === 0) {
  for (const filePath of jsonFiles(buildDir)) {
    try {
      new JsonParser(fs.readFileSync(filePath, "utf8"), path.relative(root, filePath)).parse();
    } catch (error) {
      errors.push(error.message);
    }
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.manifest_version !== 3) errors.push("manifest.json must use Manifest Version 3");
  if (!manifest.version) errors.push("manifest.json is missing a version");
  if (!manifest.name) errors.push("manifest.json is missing a name");
}

if (errors.length > 0) {
  console.error(`Firefox build validation failed with ${errors.length} error${errors.length === 1 ? "" : "s"}:`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Firefox build validation passed: ${jsonFiles(buildDir).length} JSON files checked.`);
