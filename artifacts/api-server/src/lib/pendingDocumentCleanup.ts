import { and, eq, lt } from "drizzle-orm";
import { db, documentAttachments } from "@workspace/db";
import { logger } from "./logger";
import { PrivateObjectStorage } from "./privateObjectStorage";

export const PENDING_DOCUMENT_RETENTION_MS = 24 * 60 * 60 * 1000;
export const PENDING_DOCUMENT_CLEANUP_ENV = "NEXTFORM_PENDING_DOCUMENT_CLEANUP_ENABLED";

const storage = new PrivateObjectStorage();

export function pendingDocumentCleanupEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env[PENDING_DOCUMENT_CLEANUP_ENV] === "true";
}

export async function cleanupExpiredPendingDocuments(now = new Date()) {
  if (!pendingDocumentCleanupEnabled()) return { deleted: 0, failed: 0 };

  const cutoff = new Date(now.getTime() - PENDING_DOCUMENT_RETENTION_MS);
  const expired = await db.select({
    userId: documentAttachments.userId,
    id: documentAttachments.id,
  }).from(documentAttachments).where(and(
    eq(documentAttachments.status, "pending"),
    lt(documentAttachments.createdAt, cutoff),
  ));

  let deleted = 0;
  let failed = 0;
  for (const candidate of expired) {
    try {
      const removed = await db.transaction(async (tx) => {
        const [row] = await tx.select({
          userId: documentAttachments.userId,
          id: documentAttachments.id,
          objectPath: documentAttachments.objectPath,
        }).from(documentAttachments).where(and(
          eq(documentAttachments.userId, candidate.userId),
          eq(documentAttachments.id, candidate.id),
          eq(documentAttachments.status, "pending"),
          lt(documentAttachments.createdAt, cutoff),
        )).for("update").limit(1);
        if (!row) return false;

        await storage.delete(row.objectPath);
        await tx.delete(documentAttachments).where(and(
          eq(documentAttachments.userId, row.userId),
          eq(documentAttachments.id, row.id),
          eq(documentAttachments.status, "pending"),
        ));
        return true;
      });
      if (removed) deleted += 1;
    } catch {
      failed += 1;
      logger.warn(
        { code: "PENDING_DOCUMENT_CLEANUP_RETRY_DEFERRED", documentId: candidate.id },
        "expired pending document cleanup will retry",
      );
    }
  }
  return { deleted, failed };
}
