import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupCluster, stopTemporaryPostgres, temporaryPostgresPid, type PgAdmin } from "./postgres-pool-recovery.integration";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const require = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const { Client } = require("pg");

function command(binary: string, args: string[], env = process.env) {
  execFileSync(binary, args, { cwd: root, env, stdio: "ignore", timeout: 90_000 });
}

async function snapshot(client: PgAdmin) {
  const tables = await client.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name",
  );
  const contents: Record<string, string[]> = {};
  for (const { table_name: name } of tables.rows) {
    assert.match(name, /^[a-zA-Z_][a-zA-Z0-9_]*$/);
    const result = await client.query<{ row: string }>(
      `SELECT row_to_json(t)::text AS row FROM "${name}" t ORDER BY row_to_json(t)::text`,
    );
    contents[name] = result.rows.map(row => row.row);
  }
  return contents;
}

async function main() {
  let cluster: Awaited<ReturnType<typeof setupCluster>> | undefined;
  let original: PgAdmin | undefined;
  let restored: PgAdmin | undefined;
  try {
    cluster = await setupCluster();
    command("pnpm", ["--filter", "@workspace/db", "run", "push"], {
      ...process.env, DATABASE_URL: cluster.databaseUrl,
    });
    original = new Client({ connectionString: cluster.databaseUrl }) as PgAdmin;
    await original.connect();
    for (const tenant of [0, 1]) {
      const uid = randomUUID(), company = randomUUID(), agent = randomUUID();
      await original.query(
        "INSERT INTO nextform_auth_users(id,email,password_hash) VALUES($1,$2,$3)",
        [uid, `backup-${tenant}@example.test`, "synthetic-non-login-fixture"],
      );
      for (const [id, kind, payload] of [
        [company, "client", { title: `Company ${tenant}` }],
        [agent, "agent", { title: `Agent ${tenant}`, clientId: company, content: `Instructions ${tenant}`, allowedActions: [] }],
      ] as const) {
        await original.query("INSERT INTO nextform_records(user_id,id,kind,payload) VALUES($1,$2,$3,$4::jsonb)",
          [uid, id, kind, JSON.stringify(payload)]);
      }
      for (const version of [1, 2]) {
        await original.query(
          "INSERT INTO nextform_agent_instruction_versions(user_id,agent_id,version,title,instructions) VALUES($1,$2,$3,$4,$5)",
          [uid, agent, version, `Agent ${tenant}`, `Instructions ${tenant} version ${version}`],
        );
      }
      await original.query("INSERT INTO nextform_agent_chats(user_id,agent_id) VALUES($1,$2)", [uid, agent]);
      await original.query(
        "INSERT INTO nextform_agent_chat_messages(user_id,agent_id,id,role,content,status) VALUES($1,$2,$3,'user',$4,'complete')",
        [uid, agent, randomUUID(), `Synthetic message ${tenant}`],
      );
    }
    const before = await snapshot(original);
    assert.equal(before.nextform_records.length, 4);
    assert.equal(before.nextform_agent_instruction_versions.length, 4);
    assert.equal(before.nextform_agent_chat_messages.length, 2);
    const archive = path.join(cluster.tempRoot, "synthetic.dump");
    command("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", "--file", archive, cluster.databaseUrl]);
    const targetName = "nextform_backup_restored_test";
    command("createdb", ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", "postgres", targetName]);
    const targetUrl = new URL(cluster.databaseUrl);
    targetUrl.pathname = `/${targetName}`;
    assert.notEqual(targetUrl.href, cluster.databaseUrl);
    command("pg_restore", ["--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges", "--dbname", targetUrl.href, archive]);
    restored = new Client({ connectionString: targetUrl.href }) as PgAdmin;
    await restored.connect();
    assert.deepEqual(await snapshot(restored), before, "all public tables, tenants, instructions and chat must survive restore");
    await restored.query("DELETE FROM nextform_agent_chat_messages");
    assert.equal((await snapshot(original)).nextform_agent_chat_messages.length, 2,
      "the restored database is independent of the original");
    console.log("PASS: full-schema PostgreSQL dump restores every public table, both tenants, agent versions and chat into a separate database");
    console.log("NOT TESTED: external document files, production backup scheduling, encryption key custody or recovery time guarantees");
  } finally {
    await restored?.end().catch(() => {});
    await original?.end().catch(() => {});
    if (cluster) {
      await stopTemporaryPostgres(cluster.dataDir);
      assert.equal(await temporaryPostgresPid(cluster.dataDir), undefined);
      assert.equal(path.dirname(cluster.tempRoot), tmpdir());
      assert.ok(path.basename(cluster.tempRoot).startsWith("nextform-pool-recovery-"));
      await rm(cluster.tempRoot, { recursive: true, force: true });
      await assert.rejects(access(cluster.tempRoot), { code: "ENOENT" });
      console.log("PASS: temporary original/restored databases and archive removed; PostgreSQL stopped");
    }
  }
}
void main().catch(() => {
  console.error("FAIL: isolated backup/restore check; no database URL, data or archive contents logged");
  process.exitCode = 1;
});
