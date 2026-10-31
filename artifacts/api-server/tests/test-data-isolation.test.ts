import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  authUsers, db, documentAttachments, testDataAudit, testDataSessions, workRecords,
} from "@workspace/db";
import {
  cleanupExpiredTestSessions, cleanupTestSession, createTestSession,
  deleteAllTestSessions, listTestSessions,
} from "../src/lib/testData";
import { PrivateObjectStorage } from "../src/lib/privateObjectStorage";

async function run() {
  if (process.env.NEXTFORM_ISOLATED_DATABASE !== "1") {
    throw new Error("test-data isolation suite requires NEXTFORM_ISOLATED_DATABASE=1");
  }
  const ownerUserId = randomUUID();
  const otherOwnerUserId = randomUUID();
  const email = `test-data-${ownerUserId}@example.invalid`;
  await db.insert(authUsers).values([
    { id: ownerUserId, email, passwordHash: "test-only", role: "owner" },
    { id: otherOwnerUserId, email: `test-data-${otherOwnerUserId}@example.invalid`, passwordHash: "test-only", role: "owner" },
  ]);
  try {
    const first = await createTestSession(ownerUserId);
    const testObjectPath = new PrivateObjectStorage().makeObjectPath(randomUUID(), first.session.id);
    assert.ok(testObjectPath.includes(`/testdata/${first.session.id}/documents/`),
      "test uploads use a separate private object-storage namespace");
    const promptId = randomUUID();
    await db.insert(workRecords).values({
      userId: first.session.namespaceUserId,
      id: promptId,
      kind: "prompt",
      payload: { id: promptId, title: "isolated test prompt" },
    });
    assert.equal((await db.select().from(workRecords).where(eq(workRecords.userId, ownerUserId))).length, 0);
    assert.equal((await listTestSessions(ownerUserId))[0]?.recordCount, 1);
    assert.equal((await listTestSessions(otherOwnerUserId)).length, 0, "test sessions are owner scoped");
    assert.equal((await cleanupTestSession({
      ownerUserId: otherOwnerUserId, sessionId: first.session.id, action: "delete",
    })).found, false, "another owner cannot clean the namespace");
    assert.equal((await db.select().from(workRecords).where(eq(workRecords.userId, first.session.namespaceUserId))).length, 1);

    await db.update(testDataSessions).set({
      activeRequests: 1,
      lastRequestAt: new Date(),
    }).where(eq(testDataSessions.id, first.session.id));
    const draining = await cleanupTestSession({
      ownerUserId, sessionId: first.session.id, action: "delete",
    });
    assert.equal(draining.status, "cleaning");
    assert.equal((await db.select().from(workRecords).where(eq(workRecords.userId, first.session.namespaceUserId))).length, 1,
      "cleanup must not delete data while a scoped request is in flight");
    await db.update(testDataSessions).set({ activeRequests: 0 })
      .where(eq(testDataSessions.id, first.session.id));
    const removed = await cleanupTestSession({
      ownerUserId,
      sessionId: first.session.id,
      action: "delete",
    });
    assert.equal(removed.status, "cleaned");
    assert.ok((removed.deletedCounts?.nextform_records ?? 0) === 1);
    assert.equal((removed.remainingCounts?.nextform_records ?? 0), 0);
    const repeated = await cleanupTestSession({
      ownerUserId,
      sessionId: first.session.id,
      action: "delete",
    });
    assert.equal(repeated.status, "cleaned", "single-session cleanup is idempotent");
    assert.equal((await db.select().from(workRecords).where(eq(workRecords.userId, first.session.namespaceUserId))).length, 0);

    const abandoned = await createTestSession(ownerUserId);
    const abandonedRecordId = randomUUID();
    await db.insert(workRecords).values({
      userId: abandoned.session.namespaceUserId,
      id: abandonedRecordId,
      kind: "prompt",
      payload: { id: abandonedRecordId, title: "abandoned test prompt" },
    });
    await db.update(testDataSessions).set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(testDataSessions.id, abandoned.session.id));
    await cleanupExpiredTestSessions();
    const [expiredStatus] = await db.select({ status: testDataSessions.status })
      .from(testDataSessions).where(eq(testDataSessions.id, abandoned.session.id));
    assert.equal(expiredStatus?.status, "cleaned", "expired sessions are cleaned automatically");

    const retry = await createTestSession(ownerUserId);
    const entityId = randomUUID();
    const documentId = randomUUID();
    await db.insert(workRecords).values({
      userId: retry.session.namespaceUserId,
      id: entityId,
      kind: "client",
      payload: { id: entityId, title: "test client" },
    });
    await db.insert(documentAttachments).values({
      userId: retry.session.namespaceUserId,
      id: documentId,
      entityKind: "client",
      entityId,
      fileName: "retry.png",
      category: "image",
      documentDate: "2026-10-31",
      description: "",
      mimeType: "image/png",
      fileSize: 1,
      objectPath: "invalid-test-object-path",
      status: "ready",
    });
    const failed = await cleanupTestSession({
      ownerUserId,
      sessionId: retry.session.id,
      action: "delete",
    });
    assert.equal(failed.status, "cleanup_failed");
    assert.equal(failed.errorCode, "TEST_FILE_CLEANUP_FAILED");
    assert.equal(failed.remainingCounts?.nextform_documents, 1);
    assert.equal(failed.remainingCounts?.nextform_records, 1, "failed file cleanup preserves the namespace for retry");

    await db.update(documentAttachments).set({
      objectPath: `${process.env.PRIVATE_OBJECT_DIR}/documents/${documentId}`,
    }).where(and(
      eq(documentAttachments.userId, retry.session.namespaceUserId),
      eq(documentAttachments.id, documentId),
    ));
    const retried = await cleanupTestSession({
      ownerUserId,
      sessionId: retry.session.id,
      action: "delete",
    });
    assert.equal(retried.status, "cleaned", "a failed cleanup can be retried safely");

    const allA = await createTestSession(ownerUserId);
    const allB = await createTestSession(ownerUserId);
    for (const session of [allA.session, allB.session]) {
      const id = randomUUID();
      await db.insert(workRecords).values({
        userId: session.namespaceUserId,
        id,
        kind: "prompt",
        payload: { id, title: "test-only" },
      });
    }
    const allResults = await deleteAllTestSessions(ownerUserId);
    assert.ok(allResults.length >= 2);
    assert.ok(allResults.every((result) => result.status === "cleaned"));
    assert.ok((await db.select().from(testDataAudit).where(eq(testDataAudit.ownerUserId, ownerUserId))).length >= 8);
    console.log("PASS: isolated test namespace, single/all cleanup, TTL, retry, idempotence, and audit log.");
  } finally {
    await deleteAllTestSessions(ownerUserId).catch(() => []);
    await db.delete(testDataAudit).where(eq(testDataAudit.ownerUserId, ownerUserId));
    await db.delete(testDataSessions).where(eq(testDataSessions.ownerUserId, ownerUserId));
    await db.delete(authUsers).where(eq(authUsers.id, ownerUserId));
    await db.delete(authUsers).where(eq(authUsers.id, otherOwnerUserId));
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
