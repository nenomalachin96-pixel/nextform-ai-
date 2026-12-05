import { randomUUID } from "node:crypto";
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import {
  DeleteDocumentParams,
  DeleteDocumentResponse,
  DocumentItem,
  FinalizeDocumentUploadParams,
  FinalizeDocumentUploadResponse,
  ListDocumentsQueryParams,
  ListDocumentsResponse,
  PreviewDocumentParams,
  DownloadDocumentParams,
  RequestDocumentUploadBody,
  RequestDocumentUploadResponse,
} from "@workspace/api-zod";
import { db, documentAttachments, workRecords } from "@workspace/db";
import { privateAccess, testScopeSessionId, userId } from "../middlewares/privateAccess";
import { fail, isCalendarDate, record } from "../lib/workspace";
import { PrivateObjectStorage } from "../lib/privateObjectStorage";
import { actualDocumentMime, expectedDocumentMime } from "../lib/documentValidation";
import { publishDomainEvent } from "../lib/webhookDelivery";
import {
  cleanupExpiredPendingDocuments,
  pendingDocumentCleanupEnabled,
  PENDING_DOCUMENT_RETENTION_MS,
} from "../lib/pendingDocumentCleanup";

const router: IRouter = Router();
const storage = new PrivateObjectStorage();
const MAX_FILE_SIZE = 20 * 1024 * 1024;

function safeFileName(name: string) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(trimmed)) return false;
  return true;
}

function itemResponse(row: typeof documentAttachments.$inferSelect, entityTitle: string) {
  return {
    id: row.id,
    fileName: row.fileName,
    entityKind: row.entityKind,
    entityId: row.entityId,
    entityTitle,
    category: row.category,
    documentDate: row.documentDate,
    description: row.description,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    createdAt: row.createdAt.toISOString(),
  };
}

async function removePending(uid: string, id: string, objectPath?: string) {
  if (objectPath) {
    try {
      await storage.delete(objectPath);
    } catch {
      // Preserve the database row when storage cleanup cannot be confirmed.
      fail(503, "DOCUMENT_STORAGE_UNAVAILABLE");
    }
  }
  await db.delete(documentAttachments).where(and(
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.id, id),
  ));
}

router.use(privateAccess);

if (process.env.NODE_ENV === "test" && process.env.NEXTFORM_TEST_STORAGE_DIR) {
  router.put("/__e2e/storage/:documentId", async (req, res): Promise<void> => {
    const documentId = req.params.documentId;
    if (!/^[0-9a-f-]{36}$/i.test(documentId)) {
      res.status(400).json({ error: "INVALID_INPUT" });
      return;
    }

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_FILE_SIZE) {
        res.status(413).json({ error: "FILE_TOO_LARGE" });
        return;
      }
      chunks.push(buffer);
    }
    if (size === 0) {
      res.status(400).json({ error: "INVALID_INPUT" });
      return;
    }

    const directory = path.resolve(process.env.NEXTFORM_TEST_STORAGE_DIR!);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, `${documentId}.bin`), Buffer.concat(chunks), { flag: "wx" });
    res.status(204).end();
  });
}

router.get("/documents", async (req, res): Promise<void> => {
  const query = ListDocumentsQueryParams.parse(req.query);
  const uid = userId(req);
  const filters = [
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.status, "ready"),
  ];
  if (query.category) filters.push(eq(documentAttachments.category, query.category));
  if (query.clientId) filters.push(eq(documentAttachments.entityKind, "client"), eq(documentAttachments.entityId, query.clientId));
  if (query.opportunityId) filters.push(eq(documentAttachments.entityKind, "opportunity"), eq(documentAttachments.entityId, query.opportunityId));
  if (query.projectId) filters.push(eq(documentAttachments.entityKind, "project"), eq(documentAttachments.entityId, query.projectId));
  if (query.search?.trim()) {
    const term = `%${query.search.trim()}%`;
    filters.push(or(
      ilike(documentAttachments.fileName, term),
      ilike(documentAttachments.description, term),
      sql`coalesce(${workRecords.payload}->>'title', '') ilike ${term}`,
    )!);
  }
  const rows = await db.select({
    document: documentAttachments,
    entityTitle: sql<string>`coalesce(${workRecords.payload}->>'title', '')`,
  }).from(documentAttachments).innerJoin(workRecords, and(
    eq(documentAttachments.userId, workRecords.userId),
    eq(documentAttachments.entityId, workRecords.id),
  )).where(and(...filters))
    .orderBy(desc(documentAttachments.createdAt), desc(documentAttachments.id))
    .limit(query.limit ?? 500).offset(query.offset ?? 0);
  res.json(ListDocumentsResponse.parse(rows.map(({ document, entityTitle }) =>
    itemResponse(document, entityTitle),
  )));
});

router.get("/documents/pending", async (req, res): Promise<void> => {
  const cleanupEnabled = pendingDocumentCleanupEnabled();
  if (cleanupEnabled) await cleanupExpiredPendingDocuments();
  const uid = userId(req);
  const filters = [
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.status, "pending"),
  ];
  const rows = await db.select({
    document: documentAttachments,
    entityTitle: sql<string>`coalesce(${workRecords.payload}->>'title', '')`,
  }).from(documentAttachments).leftJoin(workRecords, and(
    eq(documentAttachments.userId, workRecords.userId),
    eq(documentAttachments.entityId, workRecords.id),
  )).where(and(...filters))
    .orderBy(desc(documentAttachments.createdAt), desc(documentAttachments.id));
  res.json(ListDocumentsResponse.parse(rows.map(({ document, entityTitle }) =>
    itemResponse(document, entityTitle),
  )));
});

router.post("/documents", async (req, res): Promise<void> => {
  const requestedSize = req.body && typeof req.body === "object" ? req.body.fileSize : undefined;
  if (typeof requestedSize === "number" && requestedSize > MAX_FILE_SIZE) fail(413, "FILE_TOO_LARGE");
  const input = RequestDocumentUploadBody.parse(req.body);
  const uid = userId(req);
  if (!safeFileName(input.fileName)) fail(400, "INVALID_FILE_NAME");
  if (input.fileSize > MAX_FILE_SIZE) fail(413, "FILE_TOO_LARGE");
  const mimeType = expectedDocumentMime(input.fileName);
  if (!mimeType) fail(400, "UNSUPPORTED_FILE_TYPE");
  if (!isCalendarDate(input.documentDate)) fail(400, "INVALID_DATE");

  const parent = await record(uid, input.entityId);
  if (parent.kind !== input.entityKind) fail(404, "NOT_FOUND");

  const id = randomUUID();
  let objectPath: string;
  try {
    objectPath = storage.makeObjectPath(id, testScopeSessionId(req));
  } catch {
    fail(503, "DOCUMENT_STORAGE_UNAVAILABLE");
  }
  await db.insert(documentAttachments).values({
    userId: uid,
    id,
    entityKind: input.entityKind,
    entityId: input.entityId,
    fileName: input.fileName.trim(),
    category: input.category,
    documentDate: input.documentDate,
    description: input.description?.trim() ?? "",
    mimeType,
    fileSize: input.fileSize,
    objectPath,
    status: "pending",
  });

  try {
    const uploadUrl = await storage.createUploadUrl(objectPath, mimeType);
    res.status(201).json(RequestDocumentUploadResponse.parse({ id, uploadUrl, contentType: mimeType }));
  } catch {
    await db.delete(documentAttachments).where(and(
      eq(documentAttachments.userId, uid),
      eq(documentAttachments.id, id),
    ));
    fail(503, "DOCUMENT_STORAGE_UNAVAILABLE");
  }
});

router.post("/documents/:documentId/finalize", async (req, res): Promise<void> => {
  const { documentId } = FinalizeDocumentUploadParams.parse(req.params);
  const uid = userId(req);
  const [row] = await db.select().from(documentAttachments).where(and(
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.id, documentId),
  )).limit(1);
  if (!row) fail(404, "NOT_FOUND");
  const pendingExpired = row.status === "pending" &&
    row.createdAt.getTime() < Date.now() - PENDING_DOCUMENT_RETENTION_MS;
  const cleanupEnabled = pendingDocumentCleanupEnabled();
  if (pendingExpired && cleanupEnabled) {
    await removePending(uid, row.id, row.objectPath);
    fail(410, "UPLOAD_EXPIRED");
  }
  const preserveExpiredPending = pendingExpired && !cleanupEnabled;
  const removeInvalidPendingIfAllowed = (objectPath?: string) =>
    preserveExpiredPending ? Promise.resolve() : removePending(uid, row.id, objectPath);
  const parent = await record(uid, row.entityId);
  if (parent.kind !== row.entityKind) fail(404, "NOT_FOUND");
  if (row.status === "ready") {
    res.json(FinalizeDocumentUploadResponse.parse(itemResponse(row, parent.title)));
    return;
  }
  if (row.status !== "pending") fail(400, "UPLOAD_NOT_AVAILABLE");

  const file = storage.fileForPath(row.objectPath);
  let buffer: Buffer | null = null;
  try {
    const [metadata] = await file.getMetadata();
    const size = Number(metadata.size);
    if (Number.isSafeInteger(size) && size > MAX_FILE_SIZE) {
      await removeInvalidPendingIfAllowed(row.objectPath);
      fail(413, "FILE_TOO_LARGE");
    }
    if (!Number.isSafeInteger(size) || size !== row.fileSize) {
      await removeInvalidPendingIfAllowed(row.objectPath);
      fail(400, "UPLOAD_SIZE_MISMATCH");
    }
    [buffer] = await file.download();
  } catch (error) {
    if (error && typeof error === "object" && "code" in error) {
      const code = (error as { code?: unknown }).code;
      if (code === 404) {
        await removeInvalidPendingIfAllowed();
        fail(400, "UPLOAD_NOT_FOUND");
      }
    }
    throw error;
  }

  if (!buffer) fail(400, "UPLOAD_NOT_FOUND");
  const detectedMime = await actualDocumentMime(buffer, row.fileName);
  if (detectedMime !== row.mimeType) {
    await removeInvalidPendingIfAllowed(row.objectPath);
    fail(400, "FILE_TYPE_MISMATCH");
  }

  const [ready] = await db.update(documentAttachments).set({ status: "ready" }).where(and(
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.id, row.id),
    eq(documentAttachments.status, "pending"),
  )).returning();
  if (!ready) fail(409, "UPLOAD_STATE_CHANGED");
  await publishDomainEvent(uid, "document.uploaded", "document", ready.id);
  res.json(FinalizeDocumentUploadResponse.parse(itemResponse(ready, parent.title)));
});

async function serveDocumentFile(
  documentId: string,
  uid: string,
  inline: boolean,
  res: Response,
) {
  const [row] = await db.select().from(documentAttachments).where(and(
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.id, documentId),
    eq(documentAttachments.status, "ready"),
  )).limit(1);
  if (!row) fail(404, "NOT_FOUND");
  const file = storage.fileForPath(row.objectPath);
  const [exists] = await file.exists();
  if (!exists) fail(404, "NOT_FOUND");

  const canInline = inline && (row.mimeType === "application/pdf" || row.mimeType.startsWith("image/"));
  const encodedName = encodeURIComponent(row.fileName).replace(/['()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  res.setHeader("Content-Type", row.mimeType);
  res.setHeader("Content-Disposition", `${canInline ? "inline" : "attachment"}; filename*=UTF-8''${encodedName}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const stream = file.createReadStream();
  stream.on("error", () => {
    if (!res.headersSent) res.status(404).end();
    else res.destroy();
  });
  stream.pipe(res);
}

router.get("/documents/:documentId/file", async (req, res): Promise<void> => {
  const { documentId } = PreviewDocumentParams.parse(req.params);
  await serveDocumentFile(documentId, userId(req), true, res);
});

router.get("/documents/:documentId/download", async (req, res): Promise<void> => {
  const { documentId } = DownloadDocumentParams.parse(req.params);
  await serveDocumentFile(documentId, userId(req), false, res);
});

router.delete("/documents/:documentId", async (req, res): Promise<void> => {
  const { documentId } = DeleteDocumentParams.parse(req.params);
  const uid = userId(req);
  const [row] = await db.select().from(documentAttachments).where(and(
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.id, documentId),
  )).limit(1);
  if (!row) {
    res.status(204).end();
    return;
  }
  try {
    await storage.delete(row.objectPath);
  } catch {
    fail(503, "DOCUMENT_STORAGE_UNAVAILABLE");
  }
  await db.delete(documentAttachments).where(and(
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.id, documentId),
  ));
  DeleteDocumentResponse.parse(undefined);
  res.status(204).end();
});

export default router;
