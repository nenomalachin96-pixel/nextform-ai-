import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createServer as createTcpServer } from "node:net";
import { chmod, mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";

const databaseName = "nextform_pool_recovery_test";
const pgTools = ["initdb", "pg_ctl", "createdb"] as const;

type PgClientLike = {
  connect(): Promise<void>;
  query<Row>(text: string, values?: unknown[]): Promise<{ rows: Row[] }>;
  end(): Promise<void>;
  on(event: "error", listener: (error: unknown) => void): void;
};

function run(binary: string, args: string[]) {
  execFileSync(binary, args, { stdio: "ignore" });
}

async function getFreePort(): Promise<number> {
  const server = createTcpServer();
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

async function waitForPoolError(logs: string[], timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (logs.some((line) => {
      try {
        const entry = JSON.parse(line);
        return entry.event === "postgres_idle_client_error" && entry.code === "57P01";
      } catch {
        return false;
      }
    })) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("the shared pool did not report the terminated idle connection");
}

async function waitForDatabaseRequest(
  admin: PgClientLike,
  marker: string,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const active = await admin.query<{ active: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE datname = $1 AND state = 'active' AND query LIKE $2
      ) AS active`,
      [databaseName, `%${marker}%`],
    );
    if (active.rows[0]?.active) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("the database-backed API request did not become active in PostgreSQL");
}

async function settleWithin<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} exceeded ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function temporaryPostgresPid(dataDir: string): Promise<number | undefined> {
  try {
    const pid = Number((await readFile(path.join(dataDir, "postmaster.pid"), "utf8")).split(/\r?\n/, 1)[0]);
    if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
    const commandLine = await readFile(`/proc/${pid}/cmdline`, "utf8");
    return commandLine.includes(dataDir) ? pid : undefined;
  } catch {
    return undefined;
  }
}

async function stopTemporaryPostgres(dataDir: string): Promise<void> {
  const pid = await temporaryPostgresPid(dataDir);
  if (!pid) return;

  try {
    run("pg_ctl", ["-D", dataDir, "-m", "immediate", "-w", "stop"]);
    return;
  } catch {
    const currentPid = await temporaryPostgresPid(dataDir);
    if (!currentPid) return;
    process.kill(currentPid, "SIGTERM");
  }

  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!(await temporaryPostgresPid(dataDir))) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  const remainingPid = await temporaryPostgresPid(dataDir);
  if (remainingPid) process.kill(remainingPid, "SIGKILL");
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!(await temporaryPostgresPid(dataDir))) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("could not stop the isolated PostgreSQL test cluster");
}

function startTemporaryPostgres(
  dataDir: string,
  socketDir: string,
  port: number,
  postgresLog: string,
): void {
  run("pg_ctl", [
    "-D", dataDir,
    "-o", `-F -h 127.0.0.1 -p ${port} -k ${socketDir}`,
    "-l", postgresLog,
    "-w",
    "start",
  ]);
}

async function main() {
  for (const tool of pgTools) {
    if (execFileSync("sh", ["-lc", `command -v ${tool}`], { encoding: "utf8" }).trim() === "") {
      throw new Error(`PostgreSQL test binary is unavailable: ${tool}`);
    }
  }

  const root = await mkdtemp(path.join(tmpdir(), "nextform-pool-recovery-"));
  const dataDir = path.join(root, "data");
  const socketDir = path.join(root, "socket");
  const port = await getFreePort();
  const postgresLog = path.join(root, "postgres.log");
  let clusterInitialized = false;
  let pool: (typeof import("@workspace/db"))["pool"] | undefined;
  let admin: PgClientLike | undefined;
  let server: Server | undefined;
  const priorConsoleError = console.error;
  const poolLogs: string[] = [];
  let phase = "setup";
  const onUncaught = (error: unknown) => {
    const detail = error && typeof error === "object" ? error as { name?: unknown; code?: unknown } : {};
    process.stderr.write(`TEST_UNCAUGHT ${JSON.stringify({
      phase, name: detail.name, code: detail.code,
      poolEvents: poolLogs.map((line) => {
        try { return JSON.parse(line); } catch { return "invalid-test-log"; }
      }),
    })}\n`);
  };
  process.on("uncaughtExceptionMonitor", onUncaught);

  try {
    await mkdir(socketDir);
    await chmod(root, 0o700);
    await chmod(socketDir, 0o700);

    run("initdb", [
      "-D", dataDir,
      "--username=postgres",
      "--no-locale",
      "--encoding=UTF8",
      "--auth=trust",
    ]);
    clusterInitialized = true;
    startTemporaryPostgres(dataDir, socketDir, port, postgresLog);
    run("createdb", [
      "-h", "127.0.0.1",
      "-p", String(port),
      "-U", "postgres",
      databaseName,
    ]);

    process.env.DATABASE_URL =
      `postgresql://postgres@127.0.0.1:${port}/${databaseName}`;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = randomUUID() + randomUUID();
    console.error = (...args: unknown[]) => {
      poolLogs.push(args.map(String).join(" "));
    };

    // Import after DATABASE_URL points at the test-only PostgreSQL cluster.
    const [{ default: app }, database] = await Promise.all([
      import("../src/app"),
      import("@workspace/db"),
    ]);
    pool = database.pool;

    const require = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
    const { Client } = require("pg") as {
      Client: new (options: { connectionString: string }) => PgClientLike;
    };
    admin = new Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    phase = "interrupted-request";

    const client = await pool.connect();
    const firstConnection = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const terminatedPid = firstConnection.rows[0]?.pid;
    assert.ok(terminatedPid, "the test pool opened a real PostgreSQL connection");
    client.release();
    assert.equal(pool.idleCount, 1, "the connection is idle in the shared pool");

    const apiServer = app.listen(0, "127.0.0.1");
    server = apiServer;
    await new Promise<void>((resolve, reject) => {
      apiServer.once("listening", resolve);
      apiServer.once("error", reject);
    });
    const address = apiServer.address();
    assert.ok(address && typeof address !== "string");
    const healthUrl = `http://127.0.0.1:${address.port}/api/healthz`;
    const readinessUrl = `http://127.0.0.1:${address.port}/api/readyz`;
    assert.equal((await fetch(healthUrl)).status, 200, "the API health endpoint starts normally");
    assert.equal((await fetch(readinessUrl)).status, 200, "readiness succeeds when PostgreSQL is available");

    const termination = await admin.query<{ terminated: boolean }>(
      "SELECT pg_terminate_backend($1) AS terminated",
      [terminatedPid],
    );
    assert.equal(termination.rows[0]?.terminated, true, "the test terminated its idle backend");
    await waitForPoolError(poolLogs);
    assert.equal(
      (await fetch(readinessUrl)).status,
      200,
      "readiness recovers when the pool reconnects after an idle client disconnect",
    );
    assert.equal(
      (await fetch(healthUrl)).status,
      200,
      "the API remains available after PostgreSQL terminates an idle connection",
    );

    const reconnected = await pool.query<{ pid: number; postmaster_started_at: string }>(
      "SELECT pg_backend_pid() AS pid, pg_postmaster_start_time()::text AS postmaster_started_at",
    );
    const reconnectedPid = reconnected.rows[0]?.pid;
    const postmasterStartedAt = reconnected.rows[0]?.postmaster_started_at;
    assert.ok(
      reconnectedPid && reconnectedPid !== terminatedPid,
      "a new query reconnects through the shared pool",
    );
    assert.ok(postmasterStartedAt, "the test records the PostgreSQL server start time");
    assert.deepEqual(
      poolLogs.map((line) => JSON.parse(line)),
      [{ event: "postgres_idle_client_error", code: "57P01" }],
      "the real idle-client error is logged without connection details",
    );
    assert.equal((await fetch(healthUrl)).status, 200);

    // Exercise an HTTP request already waiting on PostgreSQL, not merely an
    // idle pool connection. Use the real /readyz handler and temporarily
    // replace only its SELECT 1 with a marked query on this disposable cluster.
    admin = new Client({ connectionString: process.env.DATABASE_URL });
    admin.on("error", (error) => {
      const code = error && typeof error === "object" && "code" in error
        ? (error as { code?: unknown }).code
        : undefined;
      poolLogs.push(JSON.stringify({
        event: "test_admin_client_error",
        code: typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : "PG_POOL_ERROR",
      }));
    });
    await admin.connect();
    const marker = `interrupted-http-${randomUUID()}`;
    const mutablePool = pool as unknown as {
      query: (...args: unknown[]) => Promise<unknown>;
    };
    const originalPoolQuery = mutablePool.query.bind(pool);
    let delayNextReadinessQuery = true;
    mutablePool.query = (...args: unknown[]) => {
      if (delayNextReadinessQuery && args[0] === "SELECT 1") {
        delayNextReadinessQuery = false;
        return originalPoolQuery(`SELECT pg_sleep(30) /* ${marker} */`);
      }
      return originalPoolQuery(...args);
    };
    try {
      const interruptedRequest = fetch(readinessUrl);
      await waitForDatabaseRequest(admin, marker);
      const poolInternals = pool as unknown as {
        _clients?: Array<{ _activeQuery?: unknown; listenerCount(event: string): number }>;
      };
      const activeClients = (poolInternals._clients ?? []).filter((client) => client._activeQuery);
      assert.equal(activeClients.length, 1, "exactly one pooled client is running the marked request");
      assert.ok(activeClients[0]!.listenerCount("error") > 0,
        "the acquired client has an error listener while its request is active");
      process.stderr.write(`TEST_CLIENTS ${JSON.stringify((poolInternals._clients ?? []).map((client) => ({
        active: Boolean(client._activeQuery), listeners: client.listenerCount("error"),
      })))}\n`);
      // The observer client is no longer needed once pg_stat_activity proves
      // the request is active. Close it before stopping PostgreSQL so its
      // intentionally severed socket cannot emit an unrelated Client error.
      await admin.end();
      admin = undefined;
      phase = "cluster-stop";
      await stopTemporaryPostgres(dataDir);
      phase = "request-settle";

      const interruptedResponse = await settleWithin(
        interruptedRequest,
        5_000,
        "the interrupted database-backed HTTP request",
      );
      assert.equal(interruptedResponse.status, 503);
      assert.deepEqual(await interruptedResponse.json(), {
        status: "not_ready",
        error: "DATABASE_UNAVAILABLE",
      });
      assert.ok(
        poolLogs.map((line) => JSON.parse(line)).some((entry) =>
          entry.event === "postgres_active_client_error" && entry.code === "57P01"),
        "the active client disconnect is consumed and logged without details",
      );
      assert.equal(
        poolLogs.some((line) => line.includes(marker) || line.includes("postgres://")),
        false,
        "pool diagnostics do not include the request marker or connection string",
      );
      assert.equal((await fetch(healthUrl)).status, 200,
        "the API process remains available after its active query is interrupted");

      startTemporaryPostgres(dataDir, socketDir, port, postgresLog);
      assert.equal((await fetch(readinessUrl)).status, 200,
        "the real readiness route succeeds with a fresh query after PostgreSQL restarts");
      const recoveredRequest = await pool.query<{ pid: number }>(
        "SELECT pg_backend_pid() AS pid",
      );
      assert.ok(recoveredRequest.rows[0]?.pid, "the API pool accepts a fresh database query");
    } finally {
      mutablePool.query = originalPoolQuery;
      if (!(await temporaryPostgresPid(dataDir))) {
        startTemporaryPostgres(dataDir, socketDir, port, postgresLog);
      }
    }

    assert.equal((await fetch(readinessUrl)).status, 200,
      "readiness remains available after the interrupted request recovery");

    console.log("PASS: active database-backed HTTP request settles after PostgreSQL stops; API survives, then readiness and a fresh query succeed after restart.");
  } finally {
    console.error = priorConsoleError;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await admin?.end().catch(() => {});
    process.off("uncaughtExceptionMonitor", onUncaught);
    await pool?.end().catch(() => {});
    try {
      if (clusterInitialized) await stopTemporaryPostgres(dataDir);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}

void main().catch((error) => {
  console.error(
    `FAIL: isolated PostgreSQL pool recovery (${error instanceof Error ? error.message : "unknown error"})`,
  );
  process.exitCode = 1;
});
