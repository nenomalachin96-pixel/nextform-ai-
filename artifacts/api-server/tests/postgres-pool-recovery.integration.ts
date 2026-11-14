import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createServer as createTcpServer } from "node:net";
import { fileURLToPath } from "node:url";
import { access, chmod, mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const databaseName = "nextform_pool_recovery_test";
const pgTools = ["initdb", "pg_ctl", "createdb"] as const;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tsxCli = path.join(root, "scripts/node_modules/tsx/dist/cli.mjs");
const apiChildPath = path.join(root, "artifacts/api-server/tests/postgres-pool-recovery-api-child.ts");
const startupStallChildPath = path.join(root, "artifacts/api-server/tests/postgres-startup-stall-child.ts");

type PgAdmin = {
  connect(): Promise<void>;
  query<Row>(text: string, values?: unknown[]): Promise<{ rows: Row[] }>;
  end(): Promise<void>;
};

function run(binary: string, args: string[]): void {
  execFileSync(binary, args, { stdio: "ignore", timeout: 20_000 });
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

async function temporaryPostgresPid(dataDir: string): Promise<number | undefined> {
  try {
    const pid = Number((await readFile(path.join(dataDir, "postmaster.pid"), "utf8")).split(/\r?\n/, 1)[0]);
    if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
    const commandLine = await readFile(`/proc/${pid}/cmdline`, "utf8");
    return commandLine.includes(dataDir) && commandLine.includes("postgres") ? pid : undefined;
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
    const stillOwnedPid = await temporaryPostgresPid(dataDir);
    if (!stillOwnedPid) return;
    process.kill(stillOwnedPid, "SIGTERM");
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!(await temporaryPostgresPid(dataDir))) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const stillOwnedPid = await temporaryPostgresPid(dataDir);
  if (stillOwnedPid) process.kill(stillOwnedPid, "SIGKILL");
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!(await temporaryPostgresPid(dataDir))) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("could not stop the isolated PostgreSQL fixture");
}

function startTemporaryPostgres(
  dataDir: string,
  socketDir: string,
  port: number,
  logPath: string,
): void {
  run("pg_ctl", [
    "-D", dataDir,
    "-o", `-F -h 127.0.0.1 -p ${port} -k ${socketDir}`,
    "-l", logPath,
    "-w",
    "start",
  ]);
}

function spawnNodeTsx(
  childPath: string,
  env: Record<string, string>,
): ChildProcess {
  return spawn(process.execPath, [tsxCli, childPath], {
    cwd: root,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: process.env.HOME ?? tmpdir(),
      NODE_ENV: "test",
      NEXTFORM_ENABLE_WEBHOOK_WORKER: "0",
      NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC: "0",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function collectOutput(child: ChildProcess): { text: () => string } {
  let text = "";
  child.stdout?.on("data", (chunk: Buffer) => { text += chunk.toString(); });
  child.stderr?.on("data", (chunk: Buffer) => { text += chunk.toString(); });
  return { text: () => text };
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return { code: child.exitCode, signal: child.signalCode };
  }
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`child process did not exit within ${timeoutMs}ms`)), timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

async function stopChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  try {
    await waitForExit(child, 3_000);
  } catch {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await waitForExit(child, 3_000);
    }
  }
}

function safeChildDiagnostic(output?: { text(): string }): string {
  const lines = output?.text()
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[REDACTED_DATABASE_URL]")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    ?? [];
  const failureLine = lines.find((line) => /Cannot find module|ERR_MODULE_NOT_FOUND|TransformError|Error:/i.test(line));
  return [failureLine, ...lines.slice(-8).filter((line) => line !== failureLine)]
    .filter((line): line is string => Boolean(line))
    .join(" | ")
    .slice(0, 1_000) ?? "";
}

async function waitForHttp(
  url: string,
  child: ChildProcess,
  timeoutMs = 8_000,
  output?: { text(): string },
): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `isolated API child exited before HTTP readiness (${child.exitCode ?? child.signalCode}): ${safeChildDiagnostic(output)}`,
      );
    }
    try {
      return await fetch(url, { signal: AbortSignal.timeout(500) });
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  }
  throw new Error(
    `isolated API did not become reachable before the test deadline (${child.exitCode ?? child.signalCode ?? "still running"}): ${safeChildDiagnostic(output)}`,
  );
}

async function waitForDatabaseMarker(
  admin: PgAdmin,
  marker: string,
  timeoutMs = 4_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await admin.query<{ active: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE datname = $1 AND state = 'active' AND query LIKE $2
      ) AS active`,
      [databaseName, `%${marker}%`],
    );
    if (result.rows[0]?.active) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("the expected isolated database query did not become active");
}

async function cancelFixtureQuery(admin: PgAdmin, marker: string): Promise<void> {
  const result = await admin.query<{ pid: number }>(
    `SELECT pid FROM pg_stat_activity
     WHERE datname = $1 AND state = 'active' AND query LIKE $2`,
    [databaseName, `%${marker}%`],
  );
  for (const row of result.rows) {
    await admin.query("SELECT pg_cancel_backend($1)", [row.pid]);
  }
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const remaining = await admin.query<{ active: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE datname = $1 AND state = 'active' AND query LIKE $2
      ) AS active`,
      [databaseName, `%${marker}%`],
    );
    if (!remaining.rows[0]?.active) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("temporary test SQL did not stop after its owning API fixture closed");
}

async function setupCluster() {
  for (const tool of pgTools) {
    execFileSync("sh", ["-lc", `command -v ${tool}`], { stdio: "ignore" });
  }
  const tempRoot = await mkdtemp(path.join(tmpdir(), "nextform-pool-recovery-"));
  await chmod(tempRoot, 0o700);
  const dataDir = path.join(tempRoot, "data");
  const socketDir = path.join(tempRoot, "socket");
  const port = await getFreePort();
  const logPath = path.join(tempRoot, "postgres.log");
  try {
    await mkdir(socketDir, { mode: 0o700 });
    run("initdb", [
      "-D", dataDir,
      "--username=postgres",
      "--no-locale",
      "--encoding=UTF8",
      "--auth=trust",
    ]);
    startTemporaryPostgres(dataDir, socketDir, port, logPath);
    run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", databaseName]);
    return {
      tempRoot,
      dataDir,
      socketDir,
      port,
      logPath,
      databaseUrl: `postgresql://postgres@127.0.0.1:${port}/${databaseName}`,
    };
  } catch (error) {
    await stopTemporaryPostgres(dataDir);
    assert.equal(await temporaryPostgresPid(dataDir), undefined);
    await rm(tempRoot, { recursive: true, force: true });
    throw error;
  }
}

async function main(): Promise<void> {
  let cluster: Awaited<ReturnType<typeof setupCluster>> | undefined;
  let admin: PgAdmin | undefined;
  let cleanupProbeChild: ChildProcess | undefined;
  let apiChild: ChildProcess | undefined;
  let startupChild: ChildProcess | undefined;
  let activeRequest: Promise<Response> | undefined;
  const fixturePassword = randomUUID();
  const apiMarker = `active-api-${randomUUID()}`;
  const startupMarker = `startup-stall-${randomUUID()}`;

  try {
    cluster = await setupCluster();
    const require = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
    const { Client } = require("pg") as { Client: new (options: { connectionString: string }) => PgAdmin };
    admin = new Client({ connectionString: cluster.databaseUrl });
    await admin.connect();

    // Prove the test controller outlives a failed API fixture process and can
    // still reach the isolated database for its finally-based cleanup.
    const cleanupProbePort = await getFreePort();
    const cleanupProbeUrl = `http://127.0.0.1:${cleanupProbePort}`;
    cleanupProbeChild = spawnNodeTsx(apiChildPath, {
      DATABASE_URL: cluster.databaseUrl,
      SESSION_SECRET: randomUUID(),
      TEST_API_PORT: String(cleanupProbePort),
      TEST_DATABASE_MARKER: `cleanup-${randomUUID()}`,
    });
    const cleanupProbeOutput = collectOutput(cleanupProbeChild);
    await waitForHttp(`${cleanupProbeUrl}/api/healthz`, cleanupProbeChild, 8_000, cleanupProbeOutput);
    assert.equal(
      (await fetch(`${cleanupProbeUrl}/__fixture/exit`, { method: "POST" })).status,
      204,
    );
    assert.equal((await waitForExit(cleanupProbeChild, 2_000)).code, 77);
    assert.deepEqual(
      (await admin.query<{ one: number }>("SELECT 1 AS one")).rows,
      [{ one: 1 }],
      "the controller survives API fixture termination and still controls its own database",
    );

    const apiPort = await getFreePort();
    const apiUrl = `http://127.0.0.1:${apiPort}`;
    apiChild = spawnNodeTsx(apiChildPath, {
      DATABASE_URL: cluster.databaseUrl,
      SESSION_SECRET: fixturePassword,
      TEST_API_PORT: String(apiPort),
      TEST_DATABASE_MARKER: apiMarker,
    });
    const apiOutput = collectOutput(apiChild);
    await waitForHttp(`${apiUrl}/api/healthz`, apiChild, 8_000, apiOutput);
    assert.equal((await fetch(`${apiUrl}/api/readyz`)).status, 200);

    // A normal query failure/reconnect path remains intact for idle clients.
    const backendResponse = await fetch(`${apiUrl}/__fixture/db-backend`);
    assert.equal(backendResponse.status, 200);
    const { pid: idleBackendPid } = await backendResponse.json() as { pid: number };
    assert.ok(Number.isSafeInteger(idleBackendPid));
    const terminated = await admin.query<{ terminated: boolean }>(
      "SELECT pg_terminate_backend($1) AS terminated",
      [idleBackendPid],
    );
    assert.equal(terminated.rows[0]?.terminated, true);
    await waitForHttp(`${apiUrl}/api/readyz`, apiChild);
    assert.equal((await fetch(`${apiUrl}/api/readyz`)).status, 200,
      "readiness reconnects after an idle backend disconnect");
    assert.equal(apiChild.exitCode, null, "idle client loss does not terminate the API child");

    // The child starts a real /readyz HTTP request whose marked SQL statement
    // is confirmed active in pg_stat_activity before the test stops this cluster.
    assert.equal((await fetch(`${apiUrl}/__fixture/delay-readiness`, { method: "POST" })).status, 204);
    const requestStartedAt = Date.now();
    activeRequest = fetch(`${apiUrl}/api/readyz`, { signal: AbortSignal.timeout(5_000) });
    await waitForDatabaseMarker(admin, apiMarker);
    assert.ok(Date.now() - requestStartedAt < 1_000,
      "the active SQL is observed before the readiness deadline");

    // Close the only controller connection before stopping the temporary DB;
    // the API child is a separate process, so its failure cannot skip cleanup.
    await admin.end();
    admin = undefined;
    await stopTemporaryPostgres(cluster.dataDir);
    const interruptedResponse = await activeRequest;
    const settledMs = Date.now() - requestStartedAt;
    assert.equal(interruptedResponse.status, 503);
    assert.deepEqual(await interruptedResponse.json(), {
      status: "not_ready",
      error: "DATABASE_UNAVAILABLE",
    });
    assert.ok(settledMs < 5_000, `interrupted request settled in ${settledMs}ms`);
    assert.equal(apiChild.exitCode, null, "the API child remains alive after active query loss");
    assert.equal((await fetch(`${apiUrl}/api/healthz`)).status, 200,
      "liveness remains available after the SQL connection is lost");
    const activeDiagnostic = apiOutput.text();
    assert.match(activeDiagnostic, /postgres_active_client_error/);
    assert.doesNotMatch(activeDiagnostic, new RegExp(apiMarker));
    assert.doesNotMatch(activeDiagnostic, /postgres(?:ql)?:\/\//);

    // Restart exactly the same temporary cluster and verify the same API pool
    // can run a fresh readiness query through a new PostgreSQL backend.
    startTemporaryPostgres(cluster.dataDir, cluster.socketDir, cluster.port, cluster.logPath);
    admin = new Client({ connectionString: cluster.databaseUrl });
    await admin.connect();
    const recoveryStartedAt = Date.now();
    const recovered = await waitForHttp(`${apiUrl}/api/readyz`, apiChild, 5_000);
    assert.equal(recovered.status, 200);
    const recoveredMs = Date.now() - recoveryStartedAt;
    assert.equal(apiChild.exitCode, null);
    assert.equal((await fetch(`${apiUrl}/__fixture/db-backend`)).status, 200);
    assert.ok(recoveredMs < 5_000, `readiness recovered in ${recoveredMs}ms`);
    console.log(
      `PASS #119: active request settled ${settledMs}ms after DB stop; API stayed live; same-cluster readiness recovered ${recoveredMs}ms after restart.`,
    );

    // #118 readiness deadline: a SQL response is deliberately stalled after a
    // real PostgreSQL connection is established; readiness must return 503,
    // while health stays up and the pool can serve a later query.
    const readinessMarker = `readiness-stall-${randomUUID()}`;
    const stallPort = await getFreePort();
    const stallApiUrl = `http://127.0.0.1:${stallPort}`;
    const stallChild = spawnNodeTsx(apiChildPath, {
      DATABASE_URL: cluster.databaseUrl,
      SESSION_SECRET: randomUUID(),
      TEST_API_PORT: String(stallPort),
      TEST_DATABASE_MARKER: readinessMarker,
    });
    const stallOutput = collectOutput(stallChild);
    try {
      await waitForHttp(`${stallApiUrl}/api/healthz`, stallChild, 8_000, stallOutput);
      assert.equal((await fetch(`${stallApiUrl}/__fixture/delay-readiness`, { method: "POST" })).status, 204);
      const readinessStartedAt = Date.now();
      const pendingReady = fetch(`${stallApiUrl}/api/readyz`, { signal: AbortSignal.timeout(5_000) });
      await waitForDatabaseMarker(admin!, readinessMarker);
      const timedOutReadiness = await pendingReady;
      const readinessMs = Date.now() - readinessStartedAt;
      assert.equal(timedOutReadiness.status, 503);
      assert.deepEqual(await timedOutReadiness.json(), {
        status: "not_ready",
        error: "DATABASE_UNAVAILABLE",
      });
      assert.ok(readinessMs < 4_000, `stalled SQL readiness returned in ${readinessMs}ms`);
      assert.equal((await fetch(`${stallApiUrl}/api/healthz`)).status, 200);
      assert.equal(stallChild.exitCode, null, "readiness timeout does not terminate the API");
      assert.doesNotMatch(stallOutput.text(), new RegExp(readinessMarker));
      assert.equal((await fetch(`${stallApiUrl}/__fixture/db-backend`)).status, 200,
        "the pool is usable after it discards a timed-out readiness client");
      const sqlErrorResponse = await fetch(`${stallApiUrl}/__fixture/sql-error`);
      assert.equal(sqlErrorResponse.status, 500);
      assert.deepEqual(await sqlErrorResponse.json(), { error: "22012" },
        "a genuine SQL error still reaches the caller with its SQLSTATE");
      assert.equal((await fetch(`${stallApiUrl}/__fixture/db-backend`)).status, 200,
        "normal queries remain usable after a genuine SQL error");
      console.log(`PASS #118 readiness: connected SQL response timed out to 503 in ${readinessMs}ms; API remained available.`);
    } finally {
      await stopChild(stallChild);
      await cancelFixtureQuery(admin!, readinessMarker);
    }

    // #118 startup recovery deadline: a real SQL response remains blocked after connection in the temporary
    // PostgreSQL server. The startup deadline must stop before listening.
    const startupPort = await getFreePort();
    startupChild = spawnNodeTsx(startupStallChildPath, {
      DATABASE_URL: cluster.databaseUrl,
      SESSION_SECRET: randomUUID(),
      PORT: String(startupPort),
      TEST_STARTUP_MARKER: startupMarker,
    });
    const startupOutput = collectOutput(startupChild);
    try {
      await waitForDatabaseMarker(admin, startupMarker);
    } catch (error) {
      throw new Error(
        `startup SQL stall not observed (child ${startupChild.exitCode ?? startupChild.signalCode ?? "running"}): ${safeChildDiagnostic(startupOutput)}; ${error instanceof Error ? error.message : "query observation failed"}`,
      );
    }
    const recoveryQueryStartedAt = Date.now();
    const startupExit = await waitForExit(startupChild, 12_000);
    const startupMs = Date.now() - recoveryQueryStartedAt;
    assert.equal(startupExit.code, 1);
    assert.equal(startupExit.signal, null);
    assert.ok(startupMs < 12_000, `stalled startup recovery exited in ${startupMs}ms`);
    assert.match(startupOutput.text(), /TEST_STARTUP_DATABASE_RECOVERY_TIMEOUT/,
      "startup stopped for the explicit recovery deadline, not an unrelated SQL error");
    assert.ok(startupMs >= 9_000, `startup deadline elapsed for ${startupMs}ms before exit`);
    assert.doesNotMatch(startupOutput.text(), /TEST_STARTUP_LISTENING|postgres:\/\//);
    assert.equal(startupChild.exitCode, 1);
    await cancelFixtureQuery(admin, startupMarker);
    const noListener = await fetch(`http://127.0.0.1:${startupPort}`, {
      signal: AbortSignal.timeout(500),
    }).then(() => false, () => true);
    assert.equal(noListener, true, "startup recovery failure leaves no API listener");
    await admin.query("SELECT 1");
    console.log(`PASS #118 startup: connected SQL response stalled; startup exited before listen in ${startupMs}ms.`);
  } finally {
    if (activeRequest) await activeRequest.catch(() => {});
    await stopChild(startupChild);
    await stopChild(cleanupProbeChild);
    await stopChild(apiChild);
    await admin?.end().catch(() => {});
    if (cluster) {
      await stopTemporaryPostgres(cluster.dataDir);
      assert.equal(await temporaryPostgresPid(cluster.dataDir), undefined);
      await rm(cluster.tempRoot, { recursive: true, force: true });
      await assert.rejects(
        access(cluster.tempRoot),
        (error: NodeJS.ErrnoException) => error.code === "ENOENT",
        "the parent controller removes only its own temporary PostgreSQL directory",
      );
    }
  }
}

export {
  setupCluster, spawnNodeTsx, collectOutput, waitForExit, stopChild,
  stopTemporaryPostgres, temporaryPostgresPid, getFreePort, waitForHttp,
};
export type { PgAdmin };

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) void main().catch((error) => {
  console.error(
    `FAIL: isolated PostgreSQL pool/readiness recovery (${error instanceof Error ? error.message : "unknown error"})`,
  );
  process.exitCode = 1;
});
