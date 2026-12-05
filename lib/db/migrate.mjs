// Applies the versioned SQL migrations in ./migrations (deploy pre-step: `pnpm run db:migrate`).
//
// Why not `drizzle-kit push`: drizzle-kit 0.31 introspects composite primary keys with their
// columns sorted alphabetically, so every key declared as (user_id, id) looks changed. Push then
// tries to drop/re-create them, Postgres refuses (dependent foreign keys), the transaction rolls
// back and drizzle-kit still exits 0: real schema changes would silently never reach the database.
//
// Databases created before migrations existed (by `push`) already match 0000_baseline. When such a
// database has no migration history yet, the baseline is recorded as applied instead of executed.
// Any error exits non-zero so the deploy stops.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const migrationsFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");
const BASELINE_TAG = "0000_baseline";
// A table that exists in every database created from the pre-migration schema.
const EXISTING_SCHEMA_MARKER = "nextform_records";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });

try {
  const journal = JSON.parse(await readFile(path.join(migrationsFolder, "meta/_journal.json"), "utf8"));
  const baseline = journal.entries.find((entry) => entry.tag === BASELINE_TAG);
  if (!baseline) throw new Error(`${BASELINE_TAG} missing from the migration journal`);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize concurrent deploys.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('nextform_db_migrate'))");
    await client.query('CREATE SCHEMA IF NOT EXISTS "drizzle"');
    await client.query(`CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
    const { rows: [{ applied }] } = await client.query('SELECT count(*)::int AS applied FROM "drizzle"."__drizzle_migrations"');
    const { rows: [{ existing }] } = await client.query("SELECT to_regclass($1) IS NOT NULL AS existing", [`public.${EXISTING_SCHEMA_MARKER}`]);
    if (applied === 0 && existing) {
      const sql = await readFile(path.join(migrationsFolder, `${BASELINE_TAG}.sql`), "utf8");
      const hash = createHash("sha256").update(sql).digest("hex");
      await client.query('INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at) VALUES ($1, $2)', [hash, baseline.when]);
      console.log(`existing schema detected: ${BASELINE_TAG} recorded as applied`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  await migrate(drizzle(pool), { migrationsFolder });
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM "drizzle"."__drizzle_migrations"');
  console.log(`migrations up to date (${rows[0].n} applied)`);
} catch (error) {
  console.error("migration failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
