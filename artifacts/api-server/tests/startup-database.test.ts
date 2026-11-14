import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type Socket } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

async function getClosedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  return port;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const databasePort = await getClosedPort();
const databasePasswordMarker = "startup-test-private-marker";
const databaseUrl =
  `postgresql://fixture:${databasePasswordMarker}@127.0.0.1:${databasePort}/fixture?connect_timeout=1`;

process.env.DATABASE_URL = databaseUrl;
process.env.NODE_ENV = "production";
process.env.SESSION_SECRET = "startup-test-session-secret";

const [{ default: app }, database] = await Promise.all([
  import("../src/app"),
  import("@workspace/db"),
]);

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve, reject) => {
  server.once("listening", resolve);
  server.once("error", reject);
});
const address = server.address();
assert.ok(address && typeof address !== "string");

try {
  const liveResponse = await fetch(`http://127.0.0.1:${address.port}/api/healthz`);
  assert.equal(liveResponse.status, 200, "liveness is independent of PostgreSQL");
  assert.deepEqual(await liveResponse.json(), { status: "ok" });

  const readyResponse = await fetch(`http://127.0.0.1:${address.port}/api/readyz`);
  const readyBody = await readyResponse.json();
  assert.equal(readyResponse.status, 503, "a failed database query cannot report readiness");
  assert.deepEqual(readyBody, {
    status: "not_ready",
    error: "DATABASE_UNAVAILABLE",
  });
  assert.equal(JSON.stringify(readyBody).includes(databasePasswordMarker), false);
  assert.equal(JSON.stringify(readyBody).includes(String(databasePort)), false);
  assert.equal(
    (await fetch(`http://127.0.0.1:${address.port}/api/healthz`)).status,
    200,
    "liveness remains available after the readiness query fails",
  );
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await database.pool.end();
}

const listenPort = await getClosedPort();
const child = spawn(
  process.execPath,
  ["--enable-source-maps", path.join(root, "artifacts/api-server/dist/index.mjs")],
  {
    cwd: root,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      PORT: String(listenPort),
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let childOutput = "";
child.stdout.on("data", (chunk: Buffer) => { childOutput += chunk.toString(); });
child.stderr.on("data", (chunk: Buffer) => { childOutput += chunk.toString(); });

const startupResult = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
  (resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("API startup did not fail promptly with PostgreSQL unavailable"));
    }, 5_000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      resolve({ code, signal });
    });
  },
);

assert.equal(startupResult.code, 1, "startup exits unsuccessfully when recovery cannot query PostgreSQL");
assert.equal(startupResult.signal, null);
assert.match(childOutput, /api_startup_database_recovery_failed/);
assert.match(childOutput, /DATABASE_UNAVAILABLE/);
assert.doesNotMatch(childOutput, /127\.0\.0\.1/);
assert.doesNotMatch(childOutput, new RegExp(String(databasePort)));
assert.doesNotMatch(childOutput, new RegExp(databasePasswordMarker));
assert.doesNotMatch(childOutput, /Server listening/);

const stalledSockets = new Set<Socket>();
const stalledDatabase = createServer((socket) => {
  stalledSockets.add(socket);
  socket.once("close", () => stalledSockets.delete(socket));
});
await new Promise<void>((resolve, reject) => {
  stalledDatabase.once("error", reject);
  stalledDatabase.listen(0, "127.0.0.1", resolve);
});
const stalledAddress = stalledDatabase.address();
assert.ok(stalledAddress && typeof stalledAddress !== "string");
const stalledDatabaseUrl =
  `postgresql://fixture:${databasePasswordMarker}@127.0.0.1:${stalledAddress.port}/fixture`;
const stalledListenPort = await getClosedPort();
const stalledChild = spawn(
  process.execPath,
  ["--enable-source-maps", path.join(root, "artifacts/api-server/dist/index.mjs")],
  {
    cwd: root,
    env: {
      ...process.env,
      DATABASE_URL: stalledDatabaseUrl,
      PORT: String(stalledListenPort),
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let stalledOutput = "";
stalledChild.stdout.on("data", (chunk: Buffer) => { stalledOutput += chunk.toString(); });
stalledChild.stderr.on("data", (chunk: Buffer) => { stalledOutput += chunk.toString(); });
const stalledStartedAt = Date.now();
let stalledResult: { code: number | null; signal: NodeJS.Signals | null };
try {
  stalledResult = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      stalledChild.kill("SIGKILL");
      reject(new Error("API startup hung on a silent PostgreSQL socket"));
    }, 8_000);
    stalledChild.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    stalledChild.once("exit", (code, signal) => {
      clearTimeout(timeout);
      resolve({ code, signal });
    });
  });
} finally {
  for (const socket of stalledSockets) socket.destroy();
  await new Promise<void>((resolve) => stalledDatabase.close(() => resolve()));
}

assert.equal(stalledResult.code, 1, "a silent PostgreSQL socket must fail startup");
assert.equal(stalledResult.signal, null);
assert.ok(
  Date.now() - stalledStartedAt < 8_000,
  "the pool connection timeout bounds startup without a retry loop",
);
assert.match(stalledOutput, /api_startup_database_recovery_failed/);
assert.match(stalledOutput, /DATABASE_UNAVAILABLE/);
assert.doesNotMatch(stalledOutput, /127\.0\.0\.1/);
assert.doesNotMatch(stalledOutput, new RegExp(String(stalledAddress.port)));
assert.doesNotMatch(stalledOutput, new RegExp(databasePasswordMarker));
assert.doesNotMatch(stalledOutput, /Server listening/);

console.log(
  "PASS: liveness/readiness are distinct, failed startup exits before listening, and silent database sockets time out safely.",
);
