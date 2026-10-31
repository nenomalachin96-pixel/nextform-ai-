import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  authSessions, authUsers, db, domainEvents, opportunityStageHistory, pool,
  webhookDeliveries, workRecords,
} from "@workspace/db";
import { CreateRecordBody } from "@workspace/api-zod";
import type { Server } from "node:http";

async function createSession(userId: string, sessionSecret: {
  createOpaqueToken: () => string;
  hashSessionToken: (token: string) => string;
}) {
  const token = sessionSecret.createOpaqueToken();
  const now = new Date();
  await db.insert(authSessions).values({
    id: randomUUID(),
    userId,
    tokenHash: sessionSecret.hashSessionToken(token),
    expiresAt: new Date(now.getTime() + 60_000),
    createdAt: now,
    lastSeenAt: now,
  });
  return `nextform_session=${token}`;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  let isLoopback = false;
  try {
    const host = new URL(databaseUrl ?? "").hostname;
    isLoopback = host === "127.0.0.1" || host === "localhost";
  } catch {
    isLoopback = false;
  }
  const explicitTestDb = databaseUrl?.includes("nextform_dedup_test") === true;
  const disposableSmokeDb = process.env.NEXTFORM_ISOLATED_DATABASE === "1" && isLoopback;
  if (process.env.NODE_ENV !== "test" || (!explicitTestDb && !disposableSmokeDb)) {
    throw new Error("Use NODE_ENV=test with a dedicated dedup test database or the disposable local smoke database.");
  }

  process.env.SESSION_SECRET = "isolated-record-dedup-test-session-secret-32-bytes-minimum";
  const [{ default: app }, sessionSecret] = await Promise.all([
    import("../src/app"),
    import("../src/lib/internalAuth"),
  ]);

  const userId = `dedup-${randomUUID()}`;
  const secondUserId = `dedup-${randomUUID()}`;
  let server: Server | undefined;
  try {
    await db.insert(authUsers).values([
      { id: userId, email: `${userId}@example.test`, passwordHash: "test-only-not-used" },
      { id: secondUserId, email: `${secondUserId}@example.test`, passwordHash: "test-only-not-used" },
    ]);
    const [cookie, secondCookie] = await Promise.all([
      createSession(userId, sessionSecret),
      createSession(secondUserId, sessionSecret),
    ]);

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const create = (session: string, input: unknown) => fetch(`${origin}/api/records`, {
      method: "POST",
      headers: {
        origin,
        cookie: session,
        "content-type": "application/json",
      },
      body: JSON.stringify(CreateRecordBody.parse(input)),
    });

    const opportunity = {
      kind: "opportunity",
      title: "  Acme   Consulting ",
      contact: " Ada Rossi ",
      source: "manual",
      status: "new",
      need: "Automatizzare la qualificazione",
      nextAction: "Pianificare una call",
      nextActionDate: "2026-11-12",
    };
    const prompt = {
      kind: "prompt",
      title: "  Follow-up   commerciale ",
      objective: "Preparare un messaggio di follow-up",
      content: "",
    };

    const assertConcurrentCreates = async (session: string, input: unknown) => {
      const responses = await Promise.all([create(session, input), create(session, input)]);
      const successIndex = responses.findIndex((response) => response.status === 201);
      const conflictIndex = responses.findIndex((response) => response.status === 409);
      assert.notEqual(successIndex, -1, "one concurrent create succeeds");
      assert.notEqual(conflictIndex, -1, "the competing create receives a managed conflict");
      const created = await responses[successIndex]!.json() as { id: string; kind: string };
      const conflict = await responses[conflictIndex]!.json() as {
        error?: string;
        existingRecordId?: string;
      };
      assert.equal(conflict.error, "DUPLICATE");
      assert.equal(conflict.existingRecordId, created.id);

      const rows = await db.select({ id: workRecords.id }).from(workRecords)
        .where(and(eq(workRecords.userId, userId), eq(workRecords.kind, input.kind)));
      assert.equal(rows.length, 1, "only one matching record is stored for this account");
      return created;
    };

    const createdOpportunity = await assertConcurrentCreates(cookie, opportunity);
    const createdPrompt = await assertConcurrentCreates(cookie, prompt);

    for (const [input, expectedId] of [
      [{ ...opportunity, title: "acme consulting", contact: "ada rossi" }, createdOpportunity.id],
      [{ ...prompt, title: "FOLLOW-UP COMMERCIALE" }, createdPrompt.id],
    ] as const) {
      const response = await create(cookie, input);
      assert.equal(response.status, 409, "a normalized retry does not create a second record");
      const body = await response.json() as { error?: string; existingRecordId?: string };
      assert.equal(body.error, "DUPLICATE");
      assert.equal(body.existingRecordId, expectedId);
    }

    for (const input of [opportunity, prompt]) {
      const response = await create(secondCookie, input);
      assert.equal(response.status, 201, "deduplication is scoped to the authenticated account");
    }

    console.info("PASS: authenticated concurrent and repeated opportunity/prompt creates are idempotent and tenant-scoped.");
  } finally {
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));

    const testUsers = [userId, secondUserId];
    await db.transaction(async (tx) => {
      await tx.delete(webhookDeliveries).where(inArray(webhookDeliveries.userId, testUsers));
      await tx.delete(domainEvents).where(inArray(domainEvents.userId, testUsers));
      await tx.delete(opportunityStageHistory).where(inArray(opportunityStageHistory.userId, testUsers));
      await tx.delete(workRecords).where(inArray(workRecords.userId, testUsers));
      await tx.delete(authSessions).where(inArray(authSessions.userId, testUsers));
      await tx.delete(authUsers).where(inArray(authUsers.id, testUsers));
    });
    await pool.end();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
