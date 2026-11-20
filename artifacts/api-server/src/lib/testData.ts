import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { authUsers, db, pool, testDataAudit, testDataSessions } from "@workspace/db";
import { PrivateObjectStorage } from "./privateObjectStorage";

const SESSION_TTL_HOURS = 12;
const MAX_OPEN_SESSIONS = 5;
const storage = new PrivateObjectStorage();

// All user-owned application tables are deliberately enumerated. Never accept
// table names or namespace IDs from a request when cleaning test data.
const USER_DATA_TABLES = [
  "nextform_webhook_deliveries",
  "nextform_domain_events",
  "nextform_api_webhooks",
  "nextform_api_keys",
  "nextform_integration_automation_runs",
  "nextform_integration_automation_rules",
  "nextform_integration_audit_logs",
  "nextform_integration_oauth_states",
  "nextform_integration_connections",
  "nextform_social_queue",
  "nextform_social_oauth_states",
  "nextform_social_connection_states",
  "nextform_social_accounts",
  "nextform_agent_chat_messages",
  "nextform_agent_chats",
  "nextform_ai_diagnostic_calls",
  "nextform_ai_diagnostic_runs",
  "nextform_lead_inbox_messages",
  "nextform_lead_inbox",
  "nextform_website_lead_submission_receipts",
  "nextform_website_lead_sources",
  "nextform_business_scraper_candidates",
  "nextform_business_scraper_targets",
  "nextform_business_scraper_scans",
  "nextform_business_scraper_audit",
  "nextform_acquisition_strategies",
  "nextform_opportunity_stage_history",
  "nextform_opportunity_activities",
  "nextform_agent_instruction_versions",
  "nextform_prompt_test_runs",
  "nextform_usage",
  "nextform_settings",
  "nextform_records",
] as const;

type Counts = Record<string, number>;
export type TestSessionStatus = "active" | "cleaning" | "cleanup_failed" | "cleaned";
export type TestCleanupResult = {
  found: boolean;
  status?: TestSessionStatus;
  deletedCounts?: Counts;
  remainingCounts?: Counts;
  errorCode?: string | null;
};

function newScopeToken() {
  return randomBytes(32).toString("base64url");
}
function tokenHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function sessionExpiry() {
  return new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000);
}
function total(counts: Counts) {
  const nonContentTables = new Set(["nextform_settings", "nextform_usage", "test_files"]);
  return Object.entries(counts).reduce(
    (sum, [table, count]) => sum + (nonContentTables.has(table) ? 0 : count),
    0,
  );
}

async function countNamespace(namespaceUserId: string): Promise<Counts> {
  const counts: Counts = {};
  for (const table of USER_DATA_TABLES) {
    const result = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM "${table}" WHERE user_id = $1`,
      [namespaceUserId],
    );
    counts[table] = Number(result.rows[0]?.count ?? 0);
  }
  const documents = await pool.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM "nextform_documents" WHERE user_id = $1',
    [namespaceUserId],
  );
  counts.nextform_documents = Number(documents.rows[0]?.count ?? 0);
  return counts;
}

async function audit(input: {
  ownerUserId: string;
  sessionId: string;
  action: string;
  status: string;
  deletedCounts?: Counts;
  remainingCounts?: Counts;
  errorCode?: string | null;
}) {
  await db.insert(testDataAudit).values({
    id: randomUUID(),
    ownerUserId: input.ownerUserId,
    sessionId: input.sessionId,
    action: input.action,
    status: input.status,
    deletedCounts: input.deletedCounts ?? {},
    remainingCounts: input.remainingCounts ?? {},
    errorCode: input.errorCode ?? null,
  });
}

export async function createTestSession(ownerUserId: string) {
  await cleanupExpiredTestSessions();
  const open = await db.select({ id: testDataSessions.id })
    .from(testDataSessions)
    .where(and(eq(testDataSessions.ownerUserId, ownerUserId), eq(testDataSessions.status, "active")));
  if (open.length >= MAX_OPEN_SESSIONS) throw new Error("TEST_SESSION_LIMIT");

  const id = randomUUID();
  const scopeToken = newScopeToken();
  const session = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(610042, hashtext(${ownerUserId}))`);
    const open = await tx.select({ id: testDataSessions.id })
      .from(testDataSessions)
      .where(and(eq(testDataSessions.ownerUserId, ownerUserId), ne(testDataSessions.status, "cleaned")));
    if (open.length >= MAX_OPEN_SESSIONS) throw new Error("TEST_SESSION_LIMIT");
    const [created] = await tx.insert(testDataSessions).values({
      id,
      ownerUserId,
      namespaceUserId: `testdata:${id}`,
      scopeTokenHash: tokenHash(scopeToken),
      status: "active",
      expiresAt: sessionExpiry(),
    }).returning();
    await tx.insert(testDataAudit).values({
      id: randomUUID(),
      ownerUserId,
      sessionId: id,
      action: "created",
      status: "active",
    });
    return created;
  });
  return { session, scopeToken };
}

export async function activateTestSession(ownerUserId: string, sessionId: string) {
  const scopeToken = newScopeToken();
  const [session] = await db.update(testDataSessions).set({
    scopeTokenHash: tokenHash(scopeToken),
    expiresAt: sessionExpiry(),
  }).where(and(
    eq(testDataSessions.id, sessionId),
    eq(testDataSessions.ownerUserId, ownerUserId),
    eq(testDataSessions.namespaceUserId, `testdata:${sessionId}`),
    eq(testDataSessions.status, "active"),
  )).returning();
  if (!session) return null;
  await audit({ ownerUserId, sessionId, action: "activated", status: "active" });
  return { session, scopeToken };
}

export async function listTestSessions(ownerUserId: string) {
  const rows = await db.select({
    session: testDataSessions,
    userEmail: authUsers.email,
  }).from(testDataSessions)
    .innerJoin(authUsers, eq(testDataSessions.ownerUserId, authUsers.id))
    .where(eq(testDataSessions.ownerUserId, ownerUserId))
    .orderBy(desc(testDataSessions.createdAt));
  const namespaceIds = rows
    .filter(({ session }) => session.namespaceUserId === `testdata:${session.id}`)
    .map(({ session }) => session.namespaceUserId);
  const countsByNamespace = new Map<string, Counts>(
    rows.map(({ session }) => [session.namespaceUserId, {}]),
  );
  await Promise.all([...USER_DATA_TABLES, "nextform_documents"].map(async (table) => {
    const result = await pool.query<{ user_id: string; count: string }>(
      `SELECT user_id, count(*)::text AS count FROM "${table}" WHERE user_id = ANY($1::text[]) GROUP BY user_id`,
      [namespaceIds],
    );
    for (const row of result.rows) {
      countsByNamespace.get(row.user_id)![table] = Number(row.count);
    }
  }));
  return rows.map(({ session, userEmail }) => {
    const safeNamespace = session.namespaceUserId === `testdata:${session.id}`;
    const counts = safeNamespace ? countsByNamespace.get(session.namespaceUserId) ?? {} : {};
    const generatedCounts = { ...counts };
    for (const [table, count] of Object.entries(session.lastDeletedCounts ?? {})) {
      generatedCounts[table] = (generatedCounts[table] ?? 0) + count;
    }
    return {
      id: session.id,
      createdAt: session.createdAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      cleanedAt: session.cleanedAt?.toISOString() ?? null,
      status: session.status as TestSessionStatus,
      sessionType: "manual" as const,
      cleanupAttempts: session.cleanupAttempts,
      cleanupErrorCode: safeNamespace ? session.cleanupErrorCode : "TEST_NAMESPACE_INVALID",
      userEmail,
      recordCounts: counts,
      recordCount: total(counts),
      generatedRecordCount: safeNamespace ? total(generatedCounts) : 0,
    };
  });
}

export async function cleanupTestSession(input: {
  ownerUserId: string;
  sessionId: string;
  action: "delete" | "ttl";
}): Promise<TestCleanupResult> {
  const [session] = await db.select().from(testDataSessions).where(and(
    eq(testDataSessions.id, input.sessionId),
    eq(testDataSessions.ownerUserId, input.ownerUserId),
  )).limit(1);
  if (!session) return { found: false as const };
  if (session.status === "cleaned") {
    return {
      found: true as const, status: "cleaned" as const,
      deletedCounts: {} as Counts, remainingCounts: {} as Counts, errorCode: null,
    };
  }
  const [namespaceOwner] = await db.select({ id: authUsers.id })
    .from(authUsers).where(eq(authUsers.id, session.namespaceUserId)).limit(1);
  if (session.namespaceUserId !== `testdata:${session.id}` || namespaceOwner) {
    const errorCode = "TEST_NAMESPACE_INVALID";
    await db.update(testDataSessions).set({
      status: "cleanup_failed",
      cleanupStartedAt: null,
      cleanupErrorCode: errorCode,
    }).where(eq(testDataSessions.id, session.id));
    await audit({
      ownerUserId: input.ownerUserId,
      sessionId: input.sessionId,
      action: input.action === "ttl" ? "ttl_cleanup" : "delete",
      status: "cleanup_failed",
      errorCode,
    }).catch(() => undefined);
    return {
      found: true as const,
      status: "cleanup_failed" as const,
      deletedCounts: {} as Counts,
      remainingCounts: {} as Counts,
      errorCode,
    };
  }
  const staleCleaning = session.status === "cleaning" &&
    (!session.cleanupStartedAt || session.cleanupStartedAt.getTime() < Date.now() - 10 * 60 * 1000);
  const staleRequestLease = session.lastRequestAt &&
    session.lastRequestAt.getTime() < Date.now() - 10 * 60 * 1000;
  if (session.activeRequests > 0 && staleRequestLease) {
    await db.update(testDataSessions).set({ activeRequests: 0 })
      .where(eq(testDataSessions.id, session.id));
    session.activeRequests = 0;
  }
  if (session.status === "cleaning" && session.activeRequests > 0 && !staleCleaning) {
    return {
      found: true as const, status: "cleaning" as const,
      deletedCounts: {} as Counts, remainingCounts: await countNamespace(session.namespaceUserId),
      errorCode: "TEST_REQUESTS_DRAINING",
    };
  }
  if (input.action === "ttl" && session.status === "active" && session.expiresAt.getTime() > Date.now()) {
    return {
      found: true as const, status: session.status as TestSessionStatus,
      deletedCounts: {} as Counts, remainingCounts: await countNamespace(session.namespaceUserId), errorCode: null,
    };
  }

  // Compare-and-set prevents two API processes or a user action and TTL worker
  // from cleaning the same namespace concurrently.
  const eligibleStatuses = ["active", "cleanup_failed"];
  const updated = await pool.query(
    `UPDATE nextform_test_data_sessions
       SET status = 'cleaning', cleanup_attempts = cleanup_attempts + 1,
           cleanup_error_code = NULL, cleanup_started_at = now()
     WHERE id = $1 AND owner_user_id = $2 AND
       (status = ANY($3::text[]) OR (status = 'cleaning' AND active_requests = 0 AND
        (cleanup_started_at IS NULL OR cleanup_started_at < now() - interval '10 minutes')))
       AND ($4::boolean = false OR expires_at <= now())
     RETURNING id`,
    [input.sessionId, input.ownerUserId, eligibleStatuses, input.action === "ttl"],
  );
  if (updated.rowCount !== 1) {
    const [current] = await db.select().from(testDataSessions).where(eq(testDataSessions.id, input.sessionId)).limit(1);
    return {
      found: true as const,
      status: (current?.status ?? "cleaning") as TestSessionStatus,
      deletedCounts: {} as Counts,
      remainingCounts: current ? await countNamespace(current.namespaceUserId) : {},
      errorCode: null,
    };
  }

  let activeRequests = 0;
  for (let attempt = 0; attempt < 20; attempt++) {
    const [leaseState] = await db.select({
      activeRequests: testDataSessions.activeRequests,
    }).from(testDataSessions).where(eq(testDataSessions.id, session.id)).limit(1);
    activeRequests = leaseState?.activeRequests ?? 0;
    if (!activeRequests) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (activeRequests > 0) {
    const remainingCounts = await countNamespace(session.namespaceUserId);
    await db.update(testDataSessions).set({ cleanupStartedAt: null })
      .where(eq(testDataSessions.id, session.id));
    await audit({
      ownerUserId: input.ownerUserId,
      sessionId: input.sessionId,
      action: input.action === "ttl" ? "ttl_cleanup" : "delete",
      status: "cleaning",
      remainingCounts,
      errorCode: "TEST_REQUESTS_DRAINING",
    });
    return {
      found: true as const,
      status: "cleaning" as const,
      deletedCounts: {} as Counts,
      remainingCounts,
      errorCode: "TEST_REQUESTS_DRAINING",
    };
  }

  const deletedCounts: Counts = {};
  const errors: string[] = [];
  try {
    const docs = await pool.query<{ id: string; object_path: string }>(
      'SELECT id, object_path FROM "nextform_documents" WHERE user_id = $1',
      [session.namespaceUserId],
    );
    const failedDocumentIds: string[] = [];
    let removedFiles = 0;
    for (const doc of docs.rows) {
      if (!storage.isTestObjectPath(doc.object_path, session.id)) {
        failedDocumentIds.push(doc.id);
        errors.push("TEST_FILE_SCOPE_VIOLATION");
        continue;
      }
      try {
        await storage.delete(doc.object_path);
        removedFiles++;
      } catch {
        failedDocumentIds.push(doc.id);
        errors.push("TEST_FILE_CLEANUP_FAILED");
      }
    }
    deletedCounts.test_files = removedFiles;

    // Keep the whole namespace intact if any private file could not be removed.
    // A later retry can then safely repeat the idempotent file deletions first.
    if (!failedDocumentIds.length) {
      const client = await pool.connect();
      const committedCounts: Counts = {};
      try {
        await client.query("BEGIN");
        if (docs.rows.length) {
          const removed = await client.query(
            'DELETE FROM "nextform_documents" WHERE user_id = $1 AND id = ANY($2::text[])',
            [session.namespaceUserId, docs.rows.map((doc) => doc.id)],
          );
          committedCounts.nextform_documents = removed.rowCount ?? 0;
        }
        for (const table of USER_DATA_TABLES) {
          const result = await client.query(
            `DELETE FROM "${table}" WHERE user_id = $1`,
            [session.namespaceUserId],
          );
          committedCounts[table] = result.rowCount ?? 0;
        }
        await client.query("COMMIT");
        Object.assign(deletedCounts, committedCounts);
      } catch {
        await client.query("ROLLBACK");
        errors.push("TEST_DATABASE_CLEANUP_FAILED");
      } finally {
        client.release();
      }
    }
  } catch {
    errors.push("TEST_DATABASE_CLEANUP_FAILED");
  }

  let remainingCounts: Counts = {};
  try {
    remainingCounts = await countNamespace(session.namespaceUserId);
  } catch {
    errors.push("TEST_DATA_COUNT_FAILED");
  }
  const remainingTotal = total(remainingCounts);
  let status: TestSessionStatus = errors.length || remainingTotal ? "cleanup_failed" : "cleaned";
  let errorCode = errors[0] ?? (remainingTotal ? "TEST_DATA_REMAINS" : null);
  await db.update(testDataSessions).set({
    status,
    cleanedAt: status === "cleaned" ? new Date() : null,
    cleanupStartedAt: null,
    cleanupErrorCode: errorCode,
    lastDeletedCounts: deletedCounts,
  }).where(eq(testDataSessions.id, session.id));
  try {
    await audit({
      ownerUserId: input.ownerUserId,
      sessionId: input.sessionId,
      action: input.action === "ttl" ? "ttl_cleanup" : "delete",
      status,
      deletedCounts,
      remainingCounts,
      errorCode,
    });
  } catch {
    // Audit failures are surfaced in the response without leaking raw errors.
    errors.push("TEST_AUDIT_WRITE_FAILED");
    status = "cleanup_failed";
    errorCode = "TEST_AUDIT_WRITE_FAILED";
    await db.update(testDataSessions).set({
      status,
      cleanedAt: null,
      cleanupErrorCode: errorCode,
    }).where(eq(testDataSessions.id, session.id));
  }
  return { found: true as const, status, deletedCounts, remainingCounts, errorCode: errors[0] ?? errorCode };
}

export async function cleanupExpiredTestSessions() {
  const due = await pool.query<{ id: string; owner_user_id: string }>(
    `SELECT id, owner_user_id
       FROM nextform_test_data_sessions
      WHERE status <> 'cleaned'
        AND (expires_at <= now()
          OR status = 'cleanup_failed'
          OR (status = 'cleaning' AND
            (cleanup_started_at IS NULL OR cleanup_started_at < now() - interval '10 minutes')))
      ORDER BY expires_at ASC
      LIMIT 20`,
  );
  for (const session of due.rows) {
    try {
      await cleanupTestSession({
        ownerUserId: session.owner_user_id,
        sessionId: session.id,
        action: "ttl",
      });
    } catch {
      // Do not log session tokens, payloads, or database messages. The session
      // remains eligible for a later safe retry.
    }
  }
}

export async function deleteAllTestSessions(ownerUserId: string) {
  const sessions = await db.select({ id: testDataSessions.id }).from(testDataSessions)
    .where(and(eq(testDataSessions.ownerUserId, ownerUserId), ne(testDataSessions.status, "cleaned")));
  const results = [];
  for (const session of sessions) {
    results.push(await cleanupTestSession({ ownerUserId, sessionId: session.id, action: "delete" }));
  }
  return results;
}
