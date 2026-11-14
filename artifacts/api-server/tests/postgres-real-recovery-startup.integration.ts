import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { access, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ChildProcess } from "node:child_process";
import {
  setupCluster, spawnNodeTsx, collectOutput, waitForExit, stopChild,
  stopTemporaryPostgres, temporaryPostgresPid, getFreePort, waitForHttp,
  type PgAdmin,
} from "./postgres-pool-recovery.integration";

// The actual API entrypoint, not a substitute recovery/helper implementation.
const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const table = "nextform_business_scraper_scans";

async function main() {
  let cluster: Awaited<ReturnType<typeof setupCluster>> | undefined;
  let admin: PgAdmin | undefined;
  let observer: PgAdmin | undefined;
  let child: ChildProcess | undefined;
  let checking: NodeJS.Timeout | undefined;
  try {
    cluster = await setupCluster();
    const require = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
    const { Client } = require("pg");
    admin = new Client({ connectionString: cluster.databaseUrl }) as PgAdmin;
    observer = new Client({ connectionString: cluster.databaseUrl }) as PgAdmin;
    await admin.connect();
    await observer.connect();
    // Only the columns used by the real recovery UPDATE; deliberately no rows,
    // so the successful path cannot create audit or target records.
    await admin.query(`CREATE TABLE ${table} (
      user_id text NOT NULL, id text NOT NULL, status text NOT NULL,
      completed_at timestamptz, PRIMARY KEY(user_id,id))`);
    await admin.query("BEGIN");
    await admin.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
    const port = await getFreePort();
    const url = `http://127.0.0.1:${port}/api/healthz`;
    const env = {
      DATABASE_URL: cluster.databaseUrl,
      SESSION_SECRET: randomUUID(),
      PORT: String(port),
      HOME: cluster.tempRoot,
      PRIVATE_OBJECT_DIR: path.join(cluster.tempRoot, "objects"),
      NEXTFORM_ENABLE_WEBHOOK_WORKER: "0",
      NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC: "0",
    };
    const started = Date.now();
    child = spawnNodeTsx(entry, env);
    const output = collectOutput(child);
    let listenerSeen = false;
    checking = setInterval(() => {
      void fetch(url, { signal: AbortSignal.timeout(150) })
        .then(() => { listenerSeen = true; }, () => {});
    }, 100);
    let blocked = false;
    const observeDeadline = Date.now() + 9_000;
    while (Date.now() < observeDeadline) {
      const result = await observer.query<{ blocked: boolean }>(
        `SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND state = 'active' AND wait_event_type = 'Lock'
          AND query ~* '^update "nextform_business_scraper_scans" set'
          AND cardinality(pg_blocking_pids(pid)) > 0
        ) AS blocked`,
      );
      if (result.rows[0]?.blocked) { blocked = true; break; }
      if (child.exitCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    if (!blocked) {
      const safe = output.text().split(/\r?\n/).filter((line) =>
        /Error:|ERR_|TransformError|api_startup|business_scan_recovery/.test(line))
        .join(" | ").replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[temporary DB]").slice(0, 1200);
      assert.fail(`exact Drizzle UPDATE was not observed; child=${child.exitCode}; ${safe}`);
    }
    const exit = await waitForExit(child, 13_000);
    const elapsed = Date.now() - started;
    clearInterval(checking);
    checking = undefined;
    assert.equal(exit.code, 1);
    assert.equal(exit.signal, null);
    assert.ok(elapsed >= 9_000 && elapsed < 15_000, `whole startup exited in ${elapsed}ms`);
    assert.equal(listenerSeen, false, "listener must never open while recovery is blocked");
    assert.match(output.text(), /api_startup_database_recovery_failed/);
    assert.match(output.text(), /DATABASE_RECOVERY_TIMEOUT/);
    assert.doesNotMatch(output.text(), /Server listening|postgres(?:ql)?:\/\/|UPDATE "nextform/i);
    await admin.query("ROLLBACK");
    // Wait for the child connection to disappear after process termination.
    for (let i = 0; i < 50; i++) {
      const active = await observer.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM pg_stat_activity
         WHERE datname = current_database() AND query ~* '^update "nextform_business_scraper_scans" set'`,
      );
      if (active.rows[0]?.count === 0) break;
      if (i === 49) assert.fail("recovery child left a PostgreSQL query behind");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    console.log(`PASS real recovery: exact Drizzle UPDATE lock observed; timeout exit ${elapsed}ms; no listener; sanitized error; child/query terminated.`);

    const successStarted = Date.now();
    child = spawnNodeTsx(entry, env);
    const successOutput = collectOutput(child);
    const response = await waitForHttp(url, child, 15_000, successOutput);
    assert.equal(response.status, 200);
    for (let i = 0; i < 100 && !successOutput.text().includes("Server listening"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.match(successOutput.text(), /business_scan_recovery_query_completed/);
    assert.match(successOutput.text(), /Server listening/);
    assert.doesNotMatch(successOutput.text(), /api_startup_database_recovery_failed/);
    console.log(`PASS real recovery: without lock the same entry/cluster listens successfully in ${Date.now() - successStarted}ms.`);
  } finally {
    if (checking) clearInterval(checking);
    await stopChild(child);
    await admin?.query("ROLLBACK").catch(() => {});
    await admin?.end().catch(() => {});
    await observer?.end().catch(() => {});
    if (cluster) {
      await stopTemporaryPostgres(cluster.dataDir);
      assert.equal(await temporaryPostgresPid(cluster.dataDir), undefined);
      await rm(cluster.tempRoot, { recursive: true, force: true });
      await assert.rejects(access(cluster.tempRoot), { code: "ENOENT" });
      console.log("PASS cleanup: owned API child, same temporary cluster and temporary directory removed.");
    }
  }
}
void main().catch((error) => {
  // No child output/connection details on failure.
  console.error("FAIL real recovery startup:", error instanceof Error ? error.message : "unknown");
  process.exitCode = 1;
});
