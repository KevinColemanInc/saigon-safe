#!/usr/bin/env node

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const root = path.resolve(__dirname, "..");
const version = JSON.parse(
  fs.readFileSync(path.join(root, "apps/browser/package.json"), "utf8"),
).version;
const chromeZip = path.resolve(
  process.env.CHROME_ZIP || path.join(root, "apps/browser/dist/dist-chrome.zip"),
);
const firefoxZip = path.resolve(
  process.env.FIREFOX_ZIP || path.join(root, "apps/browser/dist/dist-firefox.zip"),
);
const notesPath = path.resolve(
  process.env.RELEASE_NOTES || path.join(root, "apps/browser/release-notes.md"),
);

const json = async (response) => {
  const body = await response.text();
  let parsed;
  try {
    parsed = body ? JSON.parse(body) : {};
  } catch {
    parsed = { raw: body };
  }
  if (!response.ok)
    throw new Error(`${response.status} ${response.statusText}: ${JSON.stringify(parsed)}`);
  return parsed;
};

const readNotes = () =>
  fs.readFileSync(notesPath, "utf8").split(`## ${version}`)[1]?.split("\n## ")[0]?.trim() ||
  `Release ${version}`;

async function googleAccessToken() {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: required("CHROME_CLIENT_ID"),
      client_secret: required("CHROME_CLIENT_SECRET"),
      refresh_token: required("CHROME_REFRESH_TOKEN"),
      grant_type: "refresh_token",
    }),
  });
  return (await json(response)).access_token;
}

async function publishChrome() {
  const token = await googleAccessToken();
  const publisher = required("CHROME_PUBLISHER_ID");
  const item = required("CHROME_EXTENSION_ID");
  const headers = { Authorization: `Bearer ${token}`, "content-type": "application/zip" };
  const uploadUrl = `https://chromewebstore.googleapis.com/upload/v2/publishers/${publisher}/items/${item}:upload`;
  await json(await fetch(uploadUrl, { method: "POST", headers, body: fs.readFileSync(chromeZip) }));
  const publishUrl = `https://chromewebstore.googleapis.com/v2/publishers/${publisher}/items/${item}:publish`;
  await json(
    await fetch(publishUrl, { method: "POST", headers: { Authorization: `Bearer ${token}` } }),
  );
  console.log(`Submitted Chrome ${version} for review. Store notes: ${readNotes().split("\n")[0]}`);
}

function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({
    iss: required("FIREFOX_AMO_ISSUER"),
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + 300,
  });
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${crypto.createHmac("sha256", required("FIREFOX_AMO_SECRET")).update(unsigned).digest("base64url")}`;
}

async function publishFirefox() {
  const token = jwt();
  const upload = new FormData();
  upload.append("upload", new Blob([fs.readFileSync(firefoxZip)]), path.basename(firefoxZip));
  upload.append("channel", "listed");
  const base = process.env.FIREFOX_AMO_API_URL || "https://addons.mozilla.org/api/v5";
  const uploadResult = await json(
    await fetch(`${base}/addons/upload/`, {
      method: "POST",
      headers: { Authorization: `JWT ${token}` },
      body: upload,
    }),
  );
  const statusUrl = uploadResult.url || `${base}/addons/upload/${uploadResult.uuid}/`;
  const status = await json(await fetch(statusUrl, { headers: { Authorization: `JWT ${token}` } }));
  if (!status.valid)
    throw new Error(
      `Firefox AMO rejected the upload: ${JSON.stringify(status.validation || status)}`,
    );
  const versionUrl = `${base}/addons/addon/${required("FIREFOX_AMO_ADDON")}/versions/`;
  const submission = await fetch(versionUrl, {
    method: "POST",
    headers: { Authorization: `JWT ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ upload: uploadResult.uuid, release_notes: { "en-US": readNotes() } }),
  });
  await json(submission);
  console.log(`Submitted Firefox ${version} for review with synchronized AMO release notes.`);
}

if (!fs.existsSync(chromeZip) || !fs.existsSync(firefoxZip))
  throw new Error("Both Chrome and Firefox archives must exist before publishing.");
Promise.all([publishChrome(), publishFirefox()]).catch((error) => {
  console.error(error.stack || error);
  process.exit(1);
});
