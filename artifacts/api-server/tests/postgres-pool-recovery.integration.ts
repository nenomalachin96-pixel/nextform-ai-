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

    await admin.end();
    admin = undefined;
    await stopTemporaryPostgres(dataDir);
    assert.equal(
      await temporaryPostgresPid(dataDir),
      undefined,
      "the isolated PostgreSQL cluster is fully stopped",
    );
    assert.equal(
      (await fetch(healthUrl)).status,
      200,
      "the API health endpoint remains available while PostgreSQL is stopped",
    );

    startTemporaryPostgres(dataDir, socketDir, port, postgresLog);
    assert.equal(
      (await fetch(readinessUrl)).status,
      200,
      "readiness succeeds after the isolated PostgreSQL cluster restarts",
    );
    const afterRestart = await pool.query<{ pid: number; postmaster_started_at: string }>(
      "SELECT pg_backend_pid() AS pid, pg_postmaster_start_time()::text AS postmaster_started_at",
    );
    assert.ok(
      afterRestart.rows[0]?.pid && afterRestart.rows[0].postmaster_started_at !== postmasterStartedAt,
      "a fresh shared-pool query connects after PostgreSQL starts with a new server start time",
    );
    assert.equal((await fetch(healthUrl)).status, 200);

    console.log("PASS: the API stays healthy through a full isolated PostgreSQL restart and the pool reconnects.");
  } finally {
    console.error = priorConsoleError;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await admin?.end().catch(() => {});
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
