#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports, no-console */

const cp = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SCRIPT_ROOT = __dirname;
const BROWSER_ROOT = path.resolve(SCRIPT_ROOT, "..");
const BUILD_DIR = path.join(BROWSER_ROOT, "build");
const BUILD_MANIFEST_PATH = path.join(BUILD_DIR, "manifest.json");
const DEFAULT_FIREFOX_PATHS = [
  process.env.FIREFOX_PATH,
  "/Applications/Firefox.app/Contents/MacOS/firefox",
  "/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox",
].filter(Boolean);

const INSTALL_SETTLE_MS = 3000;
const SOCKET_CONNECT_TIMEOUT_MS = 2000;
const STARTUP_TIMEOUT_MS = 30000;
const IGNORED_INSTALL_STDERR_PATTERNS = [/load_ratio\(\).*irrelevant for this storage backend/i];

function debugLog(message) {
  if (!process.env.DEBUG_FIREFOX_INSTALL_TEST) {
    return;
  }

  fs.appendFileSync(
    process.env.DEBUG_FIREFOX_INSTALL_TEST,
    `${new Date().toISOString()} ${message}\n`,
  );
}

function parseArgs(argv) {
  const options = {
    keepProfile: false,
    skipBuild: false,
  };

  for (const arg of argv) {
    switch (arg) {
      case "--keep-profile":
        options.keepProfile = true;
        break;
      case "--skip-build":
        options.skipBuild = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runCommand(command, args, options = {}) {
  const result = cp.spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdio: options.stdio ?? "inherit",
    encoding: "utf8",
  });

  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with code ${result.status ?? "unknown"}`);
  }
}

function resolveFirefoxPath() {
  for (const candidate of DEFAULT_FIREFOX_PATHS) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Firefox executable not found. Set FIREFOX_PATH or install Firefox in one of: ${DEFAULT_FIREFOX_PATHS.join(", ")}`,
  );
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not determine a free port")));
        return;
      }

      const { port } = address;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(port);
      });
    });
  });
}

async function openWebSocket(url, timeoutMs) {
  if (typeof WebSocket !== "function") {
    throw new Error("Global WebSocket is not available in this Node.js runtime");
  }

  return await new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error(`Timed out connecting to ${url}`));
    }, timeoutMs);

    socket.onopen = () => {
      clearTimeout(timeout);
      resolve(socket);
    };

    socket.onerror = () => {
      clearTimeout(timeout);
      reject(new Error(`Failed to connect to ${url}`));
    };
  });
}

async function waitForBiDiSocket(port, timeoutMs) {
  const startedAt = Date.now();
  let lastError = new Error("Firefox did not expose a BiDi socket");

  while (Date.now() - startedAt < timeoutMs) {
    try {
      return await openWebSocket(`ws://127.0.0.1:${port}/session`, SOCKET_CONNECT_TIMEOUT_MS);
    } catch (error) {
      lastError = error;
      await sleep(500);
    }
  }

  throw lastError;
}

class BiDiClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();

    this.socket.onmessage = (event) => {
      const message = JSON.parse(event.data.toString());
      if (!message.id || !this.pending.has(message.id)) {
        return;
      }

      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);

      if (message.type === "error") {
        reject(new Error(`${message.error}: ${message.message}`));
        return;
      }

      resolve(message.result);
    };

    this.socket.onclose = () => {
      for (const { reject } of this.pending.values()) {
        reject(new Error("Firefox BiDi socket closed unexpectedly"));
      }
      this.pending.clear();
    };
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.socket.close();
  }
}

function findGeckoId(manifest) {
  return manifest.browser_specific_settings?.gecko?.id ?? null;
}

function filterInstallWarnings(stderrDelta) {
  return stderrDelta
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !IGNORED_INSTALL_STDERR_PATTERNS.some((pattern) => pattern.test(line)));
}

async function removeDirectory(dirPath) {
  await fsp.rm(dirPath, { recursive: true, force: true });
}

async function terminateFirefox(child, profileDir) {
  if (!child || child.killed || child.exitCode !== null) {
    return;
  }

  cp.spawnSync("pkill", ["-f", profileDir], {
    stdio: "ignore",
  });

  await Promise.race([new Promise((resolve) => child.once("exit", resolve)), sleep(5000)]);

  if (child.exitCode === null) {
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));
  }
}

async function main() {
  debugLog("main:start");
  const options = parseArgs(process.argv.slice(2));
  const firefoxPath = resolveFirefoxPath();
  debugLog(`main:firefoxPath ${firefoxPath}`);

  if (!options.skipBuild) {
    debugLog("main:build:start");
    runCommand("npm", ["run", "build:firefox"], { cwd: BROWSER_ROOT });
    debugLog("main:build:done");
  }

  if (!fs.existsSync(BUILD_MANIFEST_PATH)) {
    throw new Error(`Built manifest not found at ${BUILD_MANIFEST_PATH}`);
  }

  const manifest = JSON.parse(fs.readFileSync(BUILD_MANIFEST_PATH, "utf8"));
  const expectedExtensionId = findGeckoId(manifest);
  if (!expectedExtensionId) {
    throw new Error(`No Firefox extension ID found in ${BUILD_MANIFEST_PATH}`);
  }

  const profileDir = await fsp.mkdtemp(path.join(os.tmpdir(), "bw-ff-profile-"));
  const port = await getFreePort();
  debugLog(`main:profile ${profileDir}`);
  debugLog(`main:port ${port}`);
  const firefox = cp.spawn(
    firefoxPath,
    [
      "-foreground",
      "-no-remote",
      "-remote-debugging-port",
      String(port),
      "-profile",
      profileDir,
      "about:blank",
    ],
    {
      stdio: ["ignore", "ignore", "pipe"],
    },
  );

  let firefoxStderr = "";
  firefox.stderr.on("data", (chunk) => {
    firefoxStderr += chunk.toString();
  });

  let bidiClient;

  try {
    debugLog("main:bidi:wait");
    const socket = await waitForBiDiSocket(port, STARTUP_TIMEOUT_MS);
    bidiClient = new BiDiClient(socket);
    debugLog("main:bidi:connected");

    const session = await bidiClient.send("session.new", {
      capabilities: {
        alwaysMatch: {
          acceptInsecureCerts: true,
          webSocketUrl: true,
        },
      },
    });
    debugLog(`main:session ${session.sessionId}`);

    const installLogStart = firefoxStderr.length;
    const install = await bidiClient.send("webExtension.install", {
      extensionData: {
        type: "path",
        path: BUILD_DIR,
      },
    });
    debugLog(`main:install ${install.extension}`);
    await sleep(INSTALL_SETTLE_MS);

    if (install.extension !== expectedExtensionId) {
      throw new Error(
        `Installed extension ID mismatch. Expected ${expectedExtensionId}, got ${install.extension}`,
      );
    }

    const installWarnings = filterInstallWarnings(firefoxStderr.slice(installLogStart));
    debugLog(`main:installWarnings ${installWarnings.length}`);
    if (installWarnings.length > 0) {
      throw new Error(
        `Firefox reported warnings while installing the extension:\n${installWarnings.join("\n")}`,
      );
    }

    const summary = [
      "Firefox extension install check passed.",
      `Extension ID: ${install.extension}`,
      `Version: ${manifest.version}`,
      `Build: ${BUILD_DIR}`,
      `Firefox: ${firefoxPath}`,
      `Profile: ${profileDir}`,
      `Session: ${session.sessionId}`,
    ].join("\n");
    debugLog("main:summary");
    process.stdout.write(`${summary}\n`);
  } finally {
    debugLog("main:finally");
    if (bidiClient) {
      bidiClient.close();
    }

    await terminateFirefox(firefox, profileDir);

    if (!options.keepProfile) {
      await removeDirectory(profileDir);
    }
    debugLog("main:done");
  }
}

main().catch((error) => {
  console.error(error.stack ?? error.message);
  process.exit(1);
});
