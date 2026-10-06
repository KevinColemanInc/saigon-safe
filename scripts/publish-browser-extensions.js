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
const envPath = path.join(root, ".env");
if (typeof process.loadEnvFile === "function" && fs.existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const version = JSON.parse(
  fs.readFileSync(path.join(root, "apps/browser/package.json"), "utf8"),
).version;
const firefoxManifest = JSON.parse(
  fs.readFileSync(path.join(root, "apps/browser/src/manifest.v3.json"), "utf8"),
);
const firefoxAddon =
  process.env.FIREFOX_AMO_ADDON || firefoxManifest.__firefox__browser_specific_settings?.gecko?.id;
const chromeZip = path.resolve(
  process.env.CHROME_ZIP || path.join(root, "apps/browser/dist/dist-chrome.zip"),
);
const firefoxZip = path.resolve(
  process.env.FIREFOX_ZIP || path.join(root, "apps/browser/dist/dist-firefox.zip"),
);
const firefoxSourceZip = path.resolve(
  process.env.FIREFOX_SOURCE_ZIP ||
    path.join(root, `apps/browser/dist/firefox-amo-source-${version}.zip`),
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

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const formatFileSize = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

const formatAmoRequest = ({ method = "GET", url, body } = {}) =>
  [method, url, body].filter(Boolean).join(" ");

async function formatAmoResponse(response) {
  const headerNames = [
    "date",
    "server",
    "via",
    "x-request-id",
    "x-amzn-requestid",
    "cf-ray",
    "retry-after",
    "content-type",
    "content-length",
  ];
  const headers = headerNames
    .flatMap((name) => {
      const value = response.headers.get(name);
      return value ? [`${name}=${value}`] : [];
    })
    .join(", ");
  const body = response.ok
    ? ""
    : (await response.clone().text()).trim().replaceAll(/\s+/g, " ").slice(0, 1000);

  return [
    `${response.status} ${response.statusText || "(no status text)"}`,
    headers && `headers: ${headers}`,
    body && `body: ${JSON.stringify(body)}`,
  ]
    .filter(Boolean)
    .join("; ");
}

function formatAmoValidation(validation) {
  const messages = Array.isArray(validation?.messages) ? validation.messages : [];
  if (messages.length === 0) return JSON.stringify(validation);

  const groups = new Map();
  for (const item of messages) {
    const type = String(item.type || "issue").toUpperCase();
    const rule = Array.isArray(item.id) ? item.id[0] : item.id || "UNKNOWN_RULE";
    const key = `${type}:${rule}`;
    const group = groups.get(key) || {
      type,
      rule,
      count: 0,
      examples: [],
    };
    group.count++;
    if (group.examples.length < 5) {
      const location = [
        item.file,
        item.line && `line ${item.line}`,
        item.column && `column ${item.column}`,
      ]
        .filter(Boolean)
        .join(", ");
      group.examples.push({
        summary: item.description || item.message || "No description provided",
        location,
      });
    }
    groups.set(key, group);
  }

  const output = [
    `AMO validation rejected the package: ${validation.errors || 0} errors, ${validation.warnings || 0} warnings, ${validation.notices || 0} notices.`,
    "",
  ];
  for (const type of ["ERROR", "WARNING", "NOTICE"]) {
    const typeGroups = [...groups.values()].filter((group) => group.type === type);
    if (typeGroups.length === 0) continue;
    output.push(`${type}S:`);
    for (const group of typeGroups.sort((a, b) => b.count - a.count)) {
      output.push(`- ${group.rule} (${group.count} occurrence${group.count === 1 ? "" : "s"})`);
      for (const example of group.examples) {
        output.push(`  - ${example.summary}${example.location ? ` [${example.location}]` : ""}`);
      }
    }
    output.push("");
  }
  return output.join("\n").trim();
}

async function amoJson(request, label, requestDetails, retries = 4) {
  for (let attempt = 0; ; attempt++) {
    let response;
    const requestSummary = formatAmoRequest(requestDetails);
    console.log(
      `Firefox AMO ${label}: ${requestSummary || "request"} (attempt ${attempt + 1}/${retries + 1}).`,
    );
    try {
      response = await request();
    } catch (error) {
      if (attempt === retries) {
        const cause = error.cause?.code || error.cause?.message;
        throw new Error(
          `Firefox AMO ${label} network request failed${cause ? ` (${cause})` : ""}: ${error.message}`,
        );
      }

      const delay = 2 ** attempt * 1000;
      console.warn(
        `Firefox AMO ${label} network request failed${error.cause?.code ? ` (${error.cause.code})` : ""}; retrying in ${delay / 1000}s.`,
      );
      await sleep(delay);
      continue;
    }

    console.log(`Firefox AMO ${label} response: ${await formatAmoResponse(response)}.`);

    if (![502, 503, 504].includes(response.status) || attempt === retries) {
      try {
        return await json(response);
      } catch (error) {
        throw new Error(`Firefox AMO ${label} failed: ${error.message}`);
      }
    }

    const delay = 2 ** attempt * 1000;
    console.warn(`Firefox AMO ${label} returned ${response.status}; retrying in ${delay / 1000}s.`);
    await response.arrayBuffer();
    await sleep(delay);
  }
}

const readNotes = () =>
  fs.readFileSync(notesPath, "utf8").split(`## ${version}`)[1]?.split("\n## ")[0]?.trim() ||
  `Release ${version}`;

const chromeWebStoreScope = "https://www.googleapis.com/auth/chromewebstore";

async function serviceAccountAccessToken(keyFile) {
  const keyPath = path.resolve(root, keyFile);
  let credentials;
  try {
    credentials = JSON.parse(fs.readFileSync(keyPath, "utf8"));
  } catch (error) {
    throw new Error(
      `Unable to read CHROME_SERVICE_ACCOUNT_KEY_FILE at ${keyPath}: ${error.message}`,
    );
  }

  if (
    credentials.type !== "service_account" ||
    !credentials.client_email ||
    !credentials.private_key
  ) {
    throw new Error(
      "CHROME_SERVICE_ACCOUNT_KEY_FILE must contain a Google service-account JSON key.",
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT", kid: credentials.private_key_id })}.${encode(
    {
      iss: credentials.client_email,
      scope: chromeWebStoreScope,
      aud: credentials.token_uri || "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    },
  )}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const assertion = `${unsigned}.${signer.sign(credentials.private_key, "base64url")}`;
  const response = await fetch(credentials.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const token = await json(response);
  if (!token.access_token)
    throw new Error("Google service account token response did not include an access token.");
  return token.access_token;
}

async function googleAccessToken() {
  if (process.env.CHROME_SERVICE_ACCOUNT_KEY_FILE)
    return serviceAccountAccessToken(process.env.CHROME_SERVICE_ACCOUNT_KEY_FILE);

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
  const token = await json(response);
  if (!token.access_token)
    throw new Error("Google OAuth token response did not include an access token.");
  return token.access_token;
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

async function checkAmoSubmissionStatus(base) {
  const statusUrl = `${base}/site/`;
  const status = await amoJson(
    () => fetch(statusUrl, { headers: { Authorization: `JWT ${jwt()}` } }),
    "site status check",
    { url: statusUrl },
  );

  console.log(
    `Firefox AMO site status: read_only=${status.read_only === true}, notice=${status.notice ? "present" : "none"}, submission_warning=${status.submit_notification_warning ? "present" : "none"}.`,
  );
  if (status.notice) console.warn(`Firefox AMO site notice: ${status.notice}`);
  if (status.submit_notification_warning)
    console.warn(`Firefox AMO submission warning: ${status.submit_notification_warning}`);
  if (status.read_only)
    throw new Error(
      "Firefox AMO is in read-only mode; the Firefox release was not submitted. Try again after AMO returns to normal operation.",
    );
}

async function publishFirefox() {
  const base = process.env.FIREFOX_AMO_API_URL || "https://addons.mozilla.org/api/v5";
  await checkAmoSubmissionStatus(base);
  const uploadUrl = `${base}/addons/upload/`;
  const uploadResult = await amoJson(() => {
    const upload = new FormData();
    upload.append("upload", new Blob([fs.readFileSync(firefoxZip)]), path.basename(firefoxZip));
    upload.append("channel", "listed");
    return fetch(uploadUrl, {
      method: "POST",
      headers: { Authorization: `JWT ${jwt()}` },
      body: upload,
    });
  }, "upload", {
    method: "POST",
    url: uploadUrl,
    body: `upload=${path.basename(firefoxZip)} (${formatFileSize(fs.statSync(firefoxZip).size)}), channel=listed`,
  });
  const statusUrl = uploadResult.url || `${base}/addons/upload/${uploadResult.uuid}/`;
  let status;
  for (let attempt = 0; ; attempt++) {
    status = await amoJson(
      () => fetch(statusUrl, { headers: { Authorization: `JWT ${jwt()}` } }),
      "upload validation",
      { url: `${base}/addons/upload/<upload-id>/` },
    );
    if (status.processed || attempt === 29) break;
    await sleep(2000);
  }
  if (!status.valid)
    throw new Error(
      `Firefox AMO rejected the upload:\n${formatAmoValidation(status.validation || status)}`,
    );
  if (!firefoxAddon)
    throw new Error("Missing Firefox add-on ID in the manifest or FIREFOX_AMO_ADDON");
  const versionUrl = `${base}/addons/addon/${firefoxAddon}/versions/`;
  const versionForm = new FormData();
  versionForm.append("upload", uploadResult.uuid);
  versionForm.append(
    "source",
    new Blob([fs.readFileSync(firefoxSourceZip)]),
    path.basename(firefoxSourceZip),
  );
  await amoJson(
    () =>
      fetch(versionUrl, {
        method: "POST",
        headers: { Authorization: `JWT ${jwt()}` },
        body: versionForm,
      }),
    "version submission with source archive",
    {
      method: "POST",
      url: versionUrl,
      body: `upload=<validated AMO upload>, source=${path.basename(firefoxSourceZip)} (${formatFileSize(fs.statSync(firefoxSourceZip).size)})`,
    },
  );

  const versionDetailUrl = `${versionUrl}v${version}/`;
  await amoJson(
    () =>
      fetch(versionDetailUrl, {
        method: "PATCH",
        headers: { Authorization: `JWT ${jwt()}`, "content-type": "application/json" },
        body: JSON.stringify({ release_notes: { "en-US": readNotes() } }),
      }),
    "release notes update",
    { method: "PATCH", url: versionDetailUrl, body: "release_notes=<provided>" },
  );
  console.log(`Submitted Firefox ${version} for review with its AMO source archive and release notes.`);
}

const firefoxOnly = process.argv.includes("--firefox-only");
const chromeOnly = process.argv.includes("--chrome-only");
if (firefoxOnly && chromeOnly) {
  throw new Error("Choose either --firefox-only or --chrome-only, not both.");
}

const publish = chromeOnly
  ? !fs.existsSync(chromeZip)
    ? Promise.reject(new Error("Chrome archive does not exist."))
    : publishChrome()
  : firefoxOnly
    ? !fs.existsSync(firefoxZip)
      ? Promise.reject(new Error("Firefox extension archive does not exist."))
      : !fs.existsSync(firefoxSourceZip)
        ? Promise.reject(new Error("Firefox AMO source archive does not exist."))
      : publishFirefox()
    : !fs.existsSync(chromeZip) || !fs.existsSync(firefoxZip) || !fs.existsSync(firefoxSourceZip)
      ? Promise.reject(
          new Error("Chrome, Firefox extension, and Firefox AMO source archives must exist before publishing."),
        )
      : Promise.all([publishChrome(), publishFirefox()]);

publish.catch((error) => {
  console.error(error.stack || error);
  process.exit(1);
});
