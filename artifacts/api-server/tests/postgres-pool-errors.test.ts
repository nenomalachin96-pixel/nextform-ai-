import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { installPoolErrorHandler } from "../../../lib/db/src/pool-errors";

const pool = new EventEmitter();
const entries: Array<{ event: string; code: string }> = [];
const privateDetail = "private-connection-string-and-password-must-not-be-logged";
const shutdown = Object.assign(
  new Error(`terminating connection due to administrator command: ${privateDetail}`),
  { code: "57P01" },
);

assert.throws(() => new EventEmitter().emit("error", shutdown),
  "the original unhandled pool event would terminate the process");
installPoolErrorHandler(pool, (entry) => entries.push(entry));
assert.doesNotThrow(() => pool.emit("error", shutdown));
assert.deepEqual(entries, [{ event: "postgres_idle_client_error", code: "57P01" }]);
assert.equal(JSON.stringify(entries).includes(privateDetail), false);

assert.doesNotThrow(() => pool.emit("error", {
  code: privateDetail,
  message: privateDetail,
}));
assert.deepEqual(entries[1], {
  event: "postgres_idle_client_error",
  code: "PG_POOL_ERROR",
});

// An acquired pg Client emits a separate EventEmitter error while its query
// rejects. The event must be consumed without replacing or swallowing the
// query result; the listener is removed when the pool releases that client.
const activePool = new EventEmitter();
const activeClient = new EventEmitter();
installPoolErrorHandler(activePool, (entry) => entries.push(entry));
activePool.emit("connect", activeClient);
activePool.emit("acquire", activeClient);
assert.equal(activeClient.listenerCount("error"), 1);
assert.doesNotThrow(() => activeClient.emit("error", shutdown));
assert.deepEqual(entries[2], {
  event: "postgres_active_client_error",
  code: "57P01",
});
activePool.emit("release", shutdown, activeClient);
assert.equal(activeClient.listenerCount("error"), 1,
  "the listener remains as a no-op sink to cover release/error races");
assert.doesNotThrow(() => activeClient.emit("error", shutdown));
assert.equal(entries.length, 3, "idle client errors are reported by the pool event, not double-logged");
assert.equal(JSON.stringify(entries).includes(privateDetail), false);

// Exercise the real pg Pool event without connecting to any database or using
// environment credentials. An HTTP service must remain reachable afterward.
const require = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const { Pool } = require("pg");
const realPool = new Pool({
  host: "127.0.0.1", port: 1, user: "fixture", password: "fixture", database: "fixture",
});
const originalQuery = realPool.query;
installPoolErrorHandler(realPool, (entry) => entries.push(entry));
assert.equal(realPool.query, originalQuery, "the handler must not replace or swallow query failures");
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end('{"status":"ok"}');
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
try {
  const healthUrl = `http://127.0.0.1:${address.port}/healthz`;
  assert.equal((await fetch(healthUrl)).status, 200);
  assert.doesNotThrow(() => realPool.emit("error", shutdown));
  assert.equal((await fetch(healthUrl)).status, 200);
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await realPool.end();
}
console.log("PASS: idle PostgreSQL disconnects no longer crash the process; logs are sanitized and query failures remain failures.");
