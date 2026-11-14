import { createRequire } from "node:module";
import express from "express";

const port = Number(process.env.TEST_API_PORT);
const marker = process.env.TEST_DATABASE_MARKER ?? "";
if (!Number.isSafeInteger(port) || port < 1 || !marker) {
  throw new Error("isolated API fixture configuration is invalid");
}

const require = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const { Client } = require("pg") as {
  Client: { prototype: { query: (...args: unknown[]) => unknown } };
};
const clientPrototype = Client.prototype;
const originalQuery = clientPrototype.query;
let delayNextReadinessQuery = false;
clientPrototype.query = function (this: unknown, ...args: unknown[]) {
    const query = args[0];
    const text = typeof query === "string"
      ? query
      : query && typeof query === "object" && "text" in query
        ? (query as { text?: unknown }).text
        : undefined;
    if (!delayNextReadinessQuery || text !== "SELECT 1") {
      return originalQuery.apply(this, args);
    }
    delayNextReadinessQuery = false;
    const stalledQuery = `SELECT pg_sleep(30) /* ${marker} */`;
    if (typeof query === "string") {
      args[0] = stalledQuery;
    } else if (query && typeof query === "object") {
      (query as { text: string }).text = stalledQuery;
    }
    return originalQuery.apply(this, args);
};

const [{ default: app }, { pool }, { safeDatabaseErrorCode }] = await Promise.all([
  import("../src/app"),
  import("@workspace/db"),
  import("../src/lib/databaseError"),
]);

const fixtureApp = express();
fixtureApp.get("/__fixture/db-backend", async (_req, res) => {
  try {
    const result = await pool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    res.json({ pid: result.rows[0]?.pid });
  } catch {
    res.status(503).json({ error: "DATABASE_UNAVAILABLE" });
  }
});
fixtureApp.get("/__fixture/sql-error", async (_req, res) => {
  try {
    await pool.query("SELECT 1 / 0");
    res.status(500).json({ error: "EXPECTED_SQL_ERROR_MISSING" });
  } catch (error) {
    res.status(500).json({ error: safeDatabaseErrorCode(error) });
  }
});
fixtureApp.post("/__fixture/exit", (_req, res) => {
  res.once("finish", () => setImmediate(() => process.exit(77)));
  res.status(204).end();
});
fixtureApp.post("/__fixture/delay-readiness", (_req, res) => {
  delayNextReadinessQuery = true;
  res.status(204).end();
});
fixtureApp.use(app);

const server = fixtureApp.listen(port, "127.0.0.1", () => {
  process.stdout.write("ISOLATED_API_LISTENING\n");
});

function close(): void {
  server.closeAllConnections();
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
}

process.once("SIGTERM", close);
process.once("SIGINT", close);
