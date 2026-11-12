import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import {
  authSessions, authUsers, db, documentAttachments, pool, workRecords,
} from "@workspace/db";
import { RequestDocumentUploadBody } from "@workspace/api-zod";
import { actualDocumentMime, expectedDocumentMime } from "../src/lib/documentValidation";
import { createOpaqueToken, hashSessionToken } from "../src/lib/internalAuth";
import {
  cleanupExpiredPendingDocuments,
  pendingDocumentCleanupEnabled,
  PENDING_DOCUMENT_RETENTION_MS,
} from "../src/lib/pendingDocumentCleanup";

let documentsRouter: typeof import("../src/routes/documents").default;

function crc32(buffer: Buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipBuffer(entries: { name: string; contents: string }[]) {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const contents = Buffer.from(entry.contents);
    const crc = crc32(contents);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(contents.length, 18);
    localHeader.writeUInt32LE(contents.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    const localRecord = Buffer.concat([localHeader, name, contents]);
    localParts.push(localRecord);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(contents.length, 20);
    centralHeader.writeUInt32LE(contents.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralParts.push(Buffer.concat([centralHeader, name]));
    localOffset += localRecord.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function response() {
  const state: { status: number; body?: unknown } = { status: 200 };
  const res = {
    status(code: number) { state.status = code; return res; },
    json(body: unknown) { state.body = body; return res; },
    end() { return res; },
  };
  return { state, res };
}

async function listForUser(uid: string) {
  const layer = documentsRouter.stack.find((entry: any) => entry.route?.path === "/documents" && entry.route?.methods.get);
  assert.ok(layer, "GET /documents handler exists");
  const { state, res } = response();
  const req = { authUserId: uid, body: {}, params: {}, query: {}, method: "GET", get: () => undefined };
  await layer.route.stack[0].handle(req, res, () => {});
  return state.body as Array<{ id: string; entityTitle: string }>;
}

async function tryDeleteForUser(uid: string, documentId: string) {
  const layer = documentsRouter.stack.find((entry: any) => entry.route?.path === "/documents/:documentId" && entry.route?.methods.delete);
  assert.ok(layer, "DELETE /documents/:documentId handler exists");
  const { state, res } = response();
  const req = { authUserId: uid, body: {}, params: { documentId }, query: {}, method: "DELETE", get: () => undefined };
  await layer.route.stack[0].handle(req, res, () => {});
  return state.status;
}

async function main() {
  process.env.NEXTFORM_PENDING_DOCUMENT_CLEANUP_ENABLED = "false";
  assert.equal(pendingDocumentCleanupEnabled(), false,
    "automatic pending-upload cleanup is disabled unless explicitly enabled");
  assert.equal(pendingDocumentCleanupEnabled({ NEXTFORM_PENDING_DOCUMENT_CLEANUP_ENABLED: "true" }), true,
    "cleanup activation requires the explicit true setting");
  assert.equal(process.env.NEXTFORM_ISOLATED_DATABASE, "1",
    "document tests must run against the disposable PostgreSQL instance");
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl && ["127.0.0.1", "localhost"].includes(new URL(databaseUrl).hostname),
    "document tests refuse to connect to a non-local database");
  const configuredStorage = process.env.NEXTFORM_TEST_STORAGE_DIR;
  assert.ok(configuredStorage &&
    path.resolve(configuredStorage).startsWith(`${path.resolve(os.tmpdir())}${path.sep}`),
  "document tests require temporary private storage");

  assert.equal(expectedDocumentMime("scan.PNG"), "image/png");
  assert.equal(expectedDocumentMime("file.exe"), undefined);
  assert.equal(await actualDocumentMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "x.png"), "image/png");
  assert.equal(await actualDocumentMime(Buffer.from([0xff, 0xd8, 0xff, 0x00]), "x.jpg"), "image/jpeg");
  assert.equal(await actualDocumentMime(Buffer.from("RIFFxxxxWEBP"), "x.webp"), "image/webp");
  assert.equal(await actualDocumentMime(Buffer.from("%PDF-1.7\n"), "x.pdf"), "application/pdf");
  assert.equal(await actualDocumentMime(Buffer.from("company,contact\nExample,Person\n"), "x.csv"), "text/csv");
  assert.equal(await actualDocumentMime(Buffer.from([0x89, 0x50, 0x4e, 0x47]), "x.jpg"), null);
  assert.equal(await actualDocumentMime(Buffer.from([0x00, 0xff]), "x.csv"), null);

  const docx = zipBuffer([
    { name: "[Content_Types].xml", contents: "<Types/>" },
    { name: "word/document.xml", contents: "<document/>" },
  ]);
  const xlsx = zipBuffer([
    { name: "[Content_Types].xml", contents: "<Types/>" },
    { name: "xl/workbook.xml", contents: "<workbook/>" },
  ]);
  assert.equal(await actualDocumentMime(docx, "x.docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(await actualDocumentMime(xlsx, "x.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(await actualDocumentMime(xlsx, "x.docx"), null);
  assert.equal(await actualDocumentMime(Buffer.from("not a zip"), "x.xlsx"), null);

  const uidA = `documents-test-a-${randomUUID()}`;
  const uidB = `documents-test-b-${randomUUID()}`;
  const docA = randomUUID();
  const docB = randomUUID();
  const apiUserId = `documents-api-${randomUUID()}`;
  const otherApiUserId = `documents-api-other-${randomUUID()}`;
  const apiSessionToken = createOpaqueToken();
  const otherApiSessionToken = createOpaqueToken();
  const testStorageDir = await mkdtemp(path.join(os.tmpdir(), "nextform-documents-test-"));
  const apiUserIds = [apiUserId, otherApiUserId];
  let apiOpportunityId = "";
  let apiProjectId = "";
  try {
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "document-test-session-secret-with-more-than-32-bytes";
    process.env.PRIVATE_OBJECT_DIR = "nextform-document-test-bucket";
    process.env.NEXTFORM_TEST_STORAGE_DIR = testStorageDir;
    documentsRouter = (await import("../src/routes/documents")).default;
    await db.insert(workRecords).values([
      { userId: uidA, id: randomUUID(), kind: "client", payload: { title: "Private client A" } },
      { userId: uidB, id: randomUUID(), kind: "client", payload: { title: "Private client B" } },
    ]);
    const [clientA] = await db.select({ id: workRecords.id }).from(workRecords).where(eq(workRecords.userId, uidA)).limit(1);
    const [clientB] = await db.select({ id: workRecords.id }).from(workRecords).where(eq(workRecords.userId, uidB)).limit(1);
    assert.ok(clientA && clientB);
    const fixtureCreatedAt = new Date();
    await db.insert(documentAttachments).values([
      {
        userId: uidA, id: docA, entityKind: "client", entityId: clientA.id,
        fileName: "a.pdf", category: "invoice", documentDate: "2026-01-01",
        description: "", mimeType: "application/pdf", fileSize: 10,
        objectPath: `/private/documents/${randomUUID()}`, status: "ready", createdAt: fixtureCreatedAt,
      },
      {
        userId: uidB, id: docB, entityKind: "client", entityId: clientB.id,
        fileName: "b.pdf", category: "invoice", documentDate: "2026-01-01",
        description: "", mimeType: "application/pdf", fileSize: 10,
        objectPath: `/private/documents/${randomUUID()}`, status: "ready", createdAt: fixtureCreatedAt,
      },
    ]);
    const visibleToA = await listForUser(uidA);
    assert.deepEqual(visibleToA.map((item) => item.id), [docA]);
    assert.equal(visibleToA[0]?.entityTitle, "Private client A");
    assert.equal(await tryDeleteForUser(uidA, docB), 204, "Another account's document is not addressable by id");
    const otherDocument = await db.select({ id: documentAttachments.id }).from(documentAttachments)
      .where(and(eq(documentAttachments.userId, uidB), eq(documentAttachments.id, docB)));
    assert.equal(otherDocument.length, 1, "Attempted cross-account deletion leaves the owner's document untouched");

    const apiNow = new Date();
    await db.insert(authUsers).values(apiUserIds.map((id, index) => ({
      id,
      email: `documents-api-${index}-${randomUUID()}@example.test`,
      passwordHash: "test-only-password-hash",
    })));
    await db.insert(authSessions).values([
      {
        id: randomUUID(), userId: apiUserId, tokenHash: hashSessionToken(apiSessionToken),
        expiresAt: new Date(apiNow.getTime() + 60_000), createdAt: apiNow, lastSeenAt: apiNow,
      },
      {
        id: randomUUID(), userId: otherApiUserId, tokenHash: hashSessionToken(otherApiSessionToken),
        expiresAt: new Date(apiNow.getTime() + 60_000), createdAt: apiNow, lastSeenAt: apiNow,
      },
    ]);
    const apiClientId = randomUUID();
    apiOpportunityId = randomUUID();
    apiProjectId = randomUUID();
    await db.insert(workRecords).values([
      { userId: apiUserId, id: apiClientId, kind: "client", payload: { title: "Archive test client", versions: [] } },
      { userId: apiUserId, id: apiOpportunityId, kind: "opportunity", payload: { title: "Archive test opportunity", versions: [] } },
      { userId: apiUserId, id: apiProjectId, kind: "project", payload: { title: "Archive test project", versions: [] } },
    ]);
    const { default: app } = await import("../src/app");
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      const origin = `http://127.0.0.1:${address.port}`;
      process.env.NEXTFORM_TEST_WEB_ORIGIN = origin;
      const base = `${origin}/api`;
      const ownerCookie = `nextform_session=${apiSessionToken}`;
      const otherCookie = `nextform_session=${otherApiSessionToken}`;
      const apiRequest = (url: string, cookie = ownerCookie, init: RequestInit = {}) => fetch(url, {
        ...init,
        headers: {
          origin,
          cookie,
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
      });
    const protectedRequests = await Promise.all([
        fetch(`${base}/documents`),
        fetch(`${base}/documents/pending`),
        fetch(`${base}/documents/not-a-real-id/file`),
        fetch(`${base}/documents/not-a-real-id/download`),
        fetch(`${base}/documents`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
        fetch(`${base}/documents/not-a-real-id`, { method: "DELETE" }),
      ]);
      assert.ok(protectedRequests.every((item) => item.status === 401), "Document metadata, upload, preview, download, and delete reject unauthenticated access");

      const pdfBytes = Buffer.from("%PDF-1.7\nSynthetic archive fixture\n");
      const uploadFixture = async (input: {
        fileName: string; category: "invoice" | "contract"; entityKind: "client" | "opportunity" | "project";
        entityId: string; documentDate: string; description: string;
      }) => {
        const requestBody = RequestDocumentUploadBody.parse({ ...input, fileSize: pdfBytes.length });
        const grantResponse = await apiRequest(`${base}/documents`, ownerCookie, {
          method: "POST",
          body: JSON.stringify(requestBody),
        });
        const grantPayload = await grantResponse.text();
        assert.equal(grantResponse.status, 201,
          `${input.category} upload grant is created (HTTP ${grantResponse.status}: ${grantPayload}; request ${JSON.stringify(requestBody)})`);
        const grant = JSON.parse(grantPayload) as { id: string; uploadUrl: string };
        const storageResponse = await apiRequest(grant.uploadUrl, ownerCookie, {
          method: "PUT",
          headers: { "content-type": "application/pdf", "sec-fetch-site": "same-origin" },
          body: pdfBytes,
        });
        assert.equal(storageResponse.status, 204, "fixture bytes are written to isolated private storage");
        const finalizeResponse = await apiRequest(`${base}/documents/${grant.id}/finalize`, ownerCookie, {
          method: "POST",
          body: JSON.stringify({}),
        });
        assert.equal(finalizeResponse.status, 200, `${input.category} metadata is finalized`);
        return await finalizeResponse.json() as {
          id: string; fileName: string; entityKind: string; entityId: string; entityTitle: string;
          category: string; documentDate: string; description: string;
        };
      };

      const invoice = await uploadFixture({
        fileName: "synthetic-invoice.pdf", category: "invoice", entityKind: "opportunity",
        entityId: apiOpportunityId, documentDate: "2026-10-09", description: "Invoice archive search fixture",
      });
      const contract = await uploadFixture({
        fileName: "synthetic-contract.pdf", category: "contract", entityKind: "client",
        entityId: apiClientId, documentDate: "2026-10-10", description: "Contract archive search fixture",
      });
      const projectInvoice = await uploadFixture({
        fileName: "synthetic-project-invoice.pdf", category: "invoice", entityKind: "project",
        entityId: apiProjectId, documentDate: "2026-10-11", description: "Project invoice archive fixture",
      });
      const invoiceListResponse = await apiRequest(`${base}/documents?category=invoice&opportunityId=${apiOpportunityId}`);
      assert.equal(invoiceListResponse.status, 200);
      const invoiceRows = await invoiceListResponse.json() as typeof invoice[];
      assert.deepEqual(invoiceRows.map((item) => item.id), [invoice.id], "category and opportunity filters find only the linked invoice");
      assert.deepEqual(
        [invoiceRows[0]?.entityKind, invoiceRows[0]?.entityId, invoiceRows[0]?.entityTitle, invoiceRows[0]?.documentDate, invoiceRows[0]?.description],
        ["opportunity", apiOpportunityId, "Archive test opportunity", "2026-10-09", "Invoice archive search fixture"],
        "the API returns the CRM link, calendar date, and description",
      );
      const contractSearchResponse = await apiRequest(`${base}/documents?category=contract&search=Contract%20archive`);
      assert.equal(contractSearchResponse.status, 200);
      const contractRows = await contractSearchResponse.json() as typeof contract[];
      assert.deepEqual(contractRows.map((item) => item.id), [contract.id], "search and category filters find the contract");
      assert.equal(contractRows[0]?.entityTitle, "Archive test client", "contract remains linked to the correct client");
      assert.deepEqual(
        await (await apiRequest(`${base}/documents?clientId=${apiClientId}`)).json().then((rows) =>
          (rows as typeof contract[]).map((item) => item.id)),
        [contract.id],
        "a fresh list request after upload reads the saved client document",
      );
      const projectListResponse = await apiRequest(`${base}/documents?projectId=${apiProjectId}`);
      assert.equal(projectListResponse.status, 200);
      const projectRows = await projectListResponse.json() as typeof invoice[];
      assert.deepEqual(projectRows.map((item) => item.id), [projectInvoice.id],
        "project-specific filtering returns its linked invoice");
      assert.deepEqual(
        [projectRows[0]?.entityKind, projectRows[0]?.entityTitle, projectRows[0]?.documentDate, projectRows[0]?.description],
        ["project", "Archive test project", "2026-10-11", "Project invoice archive fixture"],
        "the project invoice retains the correct CRM record and metadata",
      );

      assert.equal((await apiRequest(`${base}/documents/${contract.id}/file`, otherCookie)).status, 404,
        "another account cannot preview the private contract");
      assert.equal((await apiRequest(`${base}/documents/${contract.id}/download`, otherCookie)).status, 404,
        "another account cannot download the private contract");
      assert.equal((await apiRequest(`${base}/documents/${contract.id}`, otherCookie, { method: "DELETE" })).status, 204,
        "cross-account deletion does not reveal whether the document exists");
      assert.deepEqual(
        await (await apiRequest(`${base}/documents?category=contract`)).json().then((rows) =>
          (rows as typeof contract[]).map((item) => item.id)),
        [contract.id],
        "another account's delete attempt leaves the owner's metadata intact",
      );
      assert.equal((await apiRequest(`${base}/documents/${contract.id}`, ownerCookie, { method: "DELETE" })).status, 204,
        "the owner can delete the archived contract");
      assert.deepEqual(await (await apiRequest(`${base}/documents?category=contract`)).json(), [],
        "deleted documents disappear from subsequent list requests");
      assert.equal((await apiRequest(`${base}/documents/${contract.id}/file`)).status, 404,
        "deleting a document also removes its private file");

      const pendingGrantResponse = await apiRequest(`${base}/documents`, ownerCookie, {
        method: "POST",
        body: JSON.stringify({
          fileName: "pending-cleanup.pdf",
          fileSize: pdfBytes.length,
          entityKind: "opportunity",
          entityId: apiOpportunityId,
          category: "invoice",
          documentDate: "2026-10-12",
          description: "Pending upload cleanup fixture",
        }),
      });
      assert.equal(pendingGrantResponse.status, 201, "an isolated pending upload can be created");
      const pendingGrant = await pendingGrantResponse.json() as { id: string; uploadUrl: string };
      const pendingStorageResponse = await apiRequest(pendingGrant.uploadUrl, ownerCookie, {
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: pdfBytes,
      });
      assert.equal(pendingStorageResponse.status, 204, "the incomplete-upload fixture is stored privately");
      const pendingRowBeforeDelete = await db.select({ status: documentAttachments.status })
        .from(documentAttachments)
        .where(and(
          eq(documentAttachments.userId, apiUserId),
          eq(documentAttachments.id, pendingGrant.id),
        ));
      assert.equal(pendingRowBeforeDelete[0]?.status, "pending");
      assert.ok((await readdir(testStorageDir)).includes(`${pendingGrant.id}.bin`),
        "the pending upload has a temporary private object before cancellation");
      assert.equal((await apiRequest(`${base}/documents/${pendingGrant.id}`, ownerCookie, {
        method: "DELETE",
      })).status, 204, "the owner can cancel an incomplete upload");
      const pendingRowAfterDelete = await db.select({ id: documentAttachments.id })
        .from(documentAttachments)
        .where(and(
          eq(documentAttachments.userId, apiUserId),
          eq(documentAttachments.id, pendingGrant.id),
        ));
      assert.deepEqual(pendingRowAfterDelete, [], "cancelling removes the pending database row");
      assert.equal((await readdir(testStorageDir)).includes(`${pendingGrant.id}.bin`), false,
        "cancelling removes the temporary private object");

      const recoveryGrantResponse = await apiRequest(`${base}/documents`, ownerCookie, {
        method: "POST",
        body: JSON.stringify({
          fileName: "reload-recovery.pdf",
          fileSize: pdfBytes.length,
          entityKind: "opportunity",
          entityId: apiOpportunityId,
          category: "invoice",
          documentDate: "2026-10-13",
          description: "Reload recovery fixture",
        }),
      });
      assert.equal(recoveryGrantResponse.status, 201);
      const recoveryGrant = await recoveryGrantResponse.json() as { id: string; uploadUrl: string };
      assert.equal((await apiRequest(recoveryGrant.uploadUrl, ownerCookie, {
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: pdfBytes,
      })).status, 204);
      const ownerPendingResponse = await apiRequest(`${base}/documents/pending`);
      assert.equal(ownerPendingResponse.status, 200);
      const ownerPending = await ownerPendingResponse.json() as Array<Record<string, unknown> & { id: string }>;
      assert.deepEqual(ownerPending.map((item) => item.id), [recoveryGrant.id],
        "a fresh authenticated list request recovers the pending upload after reload");
      assert.equal("objectPath" in ownerPending[0]!, false, "pending recovery does not expose a private storage path");
      assert.equal("uploadUrl" in ownerPending[0]!, false, "pending recovery does not expose a signed upload URL");
      assert.deepEqual(await (await apiRequest(`${base}/documents/pending`, otherCookie)).json(), [],
        "another authenticated account cannot see the owner's pending upload");
      const recoveredFinalize = await apiRequest(`${base}/documents/${recoveryGrant.id}/finalize`, ownerCookie, {
        method: "POST",
        body: JSON.stringify({}),
      });
      assert.equal(recoveredFinalize.status, 200, "the owner can retry verification after a fresh page session");
      assert.deepEqual(await (await apiRequest(`${base}/documents/pending`)).json(), [],
        "successfully verified uploads leave the pending recovery list");
      assert.equal(
        ((await (await apiRequest(`${base}/documents?opportunityId=${apiOpportunityId}`)).json()) as Array<{ id: string }>)
          .some((row) => row.id === recoveryGrant.id),
        true,
        "the recovered upload appears in the ready archive",
      );

      const disabledCleanupNow = new Date();
      const oldRecoverableId = randomUUID();
      const oldInvalidId = randomUUID();
      const oldCreatedAt = new Date(disabledCleanupNow.getTime() - PENDING_DOCUMENT_RETENTION_MS - 60_000);
      const oldRecoverablePath = `${process.env.PRIVATE_OBJECT_DIR}/documents/${oldRecoverableId}`;
      const oldInvalidPath = `${process.env.PRIVATE_OBJECT_DIR}/documents/${oldInvalidId}`;
      const invalidBytes = Buffer.from("not a PDF");
      await db.insert(documentAttachments).values([
        {
          userId: apiUserId, id: oldRecoverableId, entityKind: "opportunity", entityId: apiOpportunityId,
          fileName: "old-recoverable.pdf", category: "invoice", documentDate: "2026-10-14",
          description: "", mimeType: "application/pdf", fileSize: pdfBytes.length,
          objectPath: oldRecoverablePath, status: "pending", createdAt: oldCreatedAt,
        },
        {
          userId: apiUserId, id: oldInvalidId, entityKind: "opportunity", entityId: apiOpportunityId,
          fileName: "old-invalid.pdf", category: "invoice", documentDate: "2026-10-14",
          description: "", mimeType: "application/pdf", fileSize: invalidBytes.length,
          objectPath: oldInvalidPath, status: "pending", createdAt: oldCreatedAt,
        },
      ]);
      await Promise.all([
        writeFile(path.join(testStorageDir, `${oldRecoverableId}.bin`), pdfBytes),
        writeFile(path.join(testStorageDir, `${oldInvalidId}.bin`), invalidBytes),
      ]);
      assert.deepEqual(await cleanupExpiredPendingDocuments(disabledCleanupNow), { deleted: 0, failed: 0 },
        "direct cleanup calls are no-ops while automatic cleanup is disabled");
      const oldPendingResponse = await apiRequest(`${base}/documents/pending`);
      assert.equal(oldPendingResponse.status, 200);
      const oldPendingItems = await oldPendingResponse.json() as Array<{ id: string }>;
      assert.ok(oldPendingItems.some((item) => item.id === oldRecoverableId));
      assert.ok(oldPendingItems.some((item) => item.id === oldInvalidId),
        "opening the pending-upload list preserves and shows old uploads while cleanup is disabled");
      assert.ok((await readdir(testStorageDir)).includes(`${oldRecoverableId}.bin`));
      assert.ok((await readdir(testStorageDir)).includes(`${oldInvalidId}.bin`));

      const oldRecoveryResponse = await apiRequest(`${base}/documents/${oldRecoverableId}/finalize`, ownerCookie, {
        method: "POST",
        body: JSON.stringify({}),
      });
      assert.equal(oldRecoveryResponse.status, 200,
        "the owner can successfully recover an upload older than 24 hours while cleanup is disabled");
      const oldRecoveredRow = await db.select({ status: documentAttachments.status })
        .from(documentAttachments)
        .where(and(eq(documentAttachments.userId, apiUserId), eq(documentAttachments.id, oldRecoverableId)));
      assert.equal(oldRecoveredRow[0]?.status, "ready");
      assert.ok((await readdir(testStorageDir)).includes(`${oldRecoverableId}.bin`),
        "successful recovery keeps the uploaded object");

      const oldInvalidRecoveryResponse = await apiRequest(`${base}/documents/${oldInvalidId}/finalize`, ownerCookie, {
        method: "POST",
        body: JSON.stringify({}),
      });
      assert.equal(oldInvalidRecoveryResponse.status, 400,
        "invalid old content reports a validation error without triggering age cleanup");
      const preservedInvalidRow = await db.select({ id: documentAttachments.id, status: documentAttachments.status })
        .from(documentAttachments)
        .where(and(eq(documentAttachments.userId, apiUserId), eq(documentAttachments.id, oldInvalidId)));
      assert.deepEqual(preservedInvalidRow, [{ id: oldInvalidId, status: "pending" }],
        "failed verification does not remove old pending metadata while cleanup is disabled");
      assert.ok((await readdir(testStorageDir)).includes(`${oldInvalidId}.bin`),
        "failed verification does not remove the old private object while cleanup is disabled");
      assert.equal(await tryDeleteForUser(apiUserId, oldInvalidId), 204,
        "the existing explicit owner delete remains available for an old pending upload");

      const cleanupNow = new Date();
      const expiredPendingId = randomUUID();
      const freshOtherPendingId = randomUUID();
      const expiredCreatedAt = new Date(cleanupNow.getTime() - PENDING_DOCUMENT_RETENTION_MS - 1);
      const freshCreatedAt = new Date(cleanupNow.getTime() - PENDING_DOCUMENT_RETENTION_MS + 60_000);
      const otherClientId = randomUUID();
      await db.insert(workRecords).values({
        userId: otherApiUserId,
        id: otherClientId,
        kind: "client",
        payload: { title: "Other account cleanup fixture", versions: [] },
      });
      const expiredObjectPath = `${process.env.PRIVATE_OBJECT_DIR}/documents/${expiredPendingId}`;
      const freshOtherObjectPath = `${process.env.PRIVATE_OBJECT_DIR}/documents/${freshOtherPendingId}`;
      await db.insert(documentAttachments).values([
        {
          userId: apiUserId, id: expiredPendingId, entityKind: "opportunity", entityId: apiOpportunityId,
          fileName: "expired-pending.pdf", category: "invoice", documentDate: "2026-10-14",
          description: "", mimeType: "application/pdf", fileSize: pdfBytes.length,
          objectPath: expiredObjectPath, status: "pending", createdAt: expiredCreatedAt,
        },
        {
          userId: otherApiUserId, id: freshOtherPendingId, entityKind: "client", entityId: otherClientId,
          fileName: "fresh-other-pending.pdf", category: "invoice", documentDate: "2026-10-14",
          description: "", mimeType: "application/pdf", fileSize: pdfBytes.length,
          objectPath: freshOtherObjectPath, status: "pending", createdAt: freshCreatedAt,
        },
      ]);
      await Promise.all([
        writeFile(path.join(testStorageDir, `${expiredPendingId}.bin`), pdfBytes),
        writeFile(path.join(testStorageDir, `${freshOtherPendingId}.bin`), pdfBytes),
      ]);
      process.env.NEXTFORM_PENDING_DOCUMENT_CLEANUP_ENABLED = "true";
      assert.equal(pendingDocumentCleanupEnabled(), true,
        "automatic cleanup is enabled only by the explicit opt-in");
      const cleanupResult = await cleanupExpiredPendingDocuments(cleanupNow);
      assert.deepEqual(cleanupResult, { deleted: 1, failed: 0 },
        "the retention cleanup deletes expired pending uploads but keeps fresh ones");
      assert.deepEqual(
        await db.select({ id: documentAttachments.id }).from(documentAttachments)
          .where(and(eq(documentAttachments.userId, apiUserId), eq(documentAttachments.id, expiredPendingId))),
        [],
        "expiry removes the stale database record",
      );
      assert.equal((await readdir(testStorageDir)).includes(`${expiredPendingId}.bin`), false,
        "expiry removes the stale private temporary object");
      assert.equal(
        (await db.select({ id: documentAttachments.id }).from(documentAttachments)
          .where(and(eq(documentAttachments.userId, otherApiUserId), eq(documentAttachments.id, freshOtherPendingId)))).length,
        1,
        "expiry cleanup leaves another account's fresh upload untouched",
      );
      assert.equal((await readdir(testStorageDir)).includes(`${freshOtherPendingId}.bin`), true,
        "a fresh private object remains available after cleanup");

      const cleanupFailureId = randomUUID();
      await db.insert(documentAttachments).values({
        userId: apiUserId, id: cleanupFailureId, entityKind: "opportunity", entityId: apiOpportunityId,
        fileName: "cleanup-failure.pdf", category: "invoice", documentDate: "2026-10-14",
        description: "", mimeType: "application/pdf", fileSize: pdfBytes.length,
        objectPath: `${process.env.PRIVATE_OBJECT_DIR}/documents/not-a-uuid`,
        status: "pending", createdAt: new Date(Date.now() - PENDING_DOCUMENT_RETENTION_MS - 60_000),
      });
      assert.deepEqual(await cleanupExpiredPendingDocuments(), { deleted: 0, failed: 1 },
        "failed storage cleanup leaves the pending row for a later retry");
      const pendingAfterCleanupFailure = await apiRequest(`${base}/documents/pending`);
      assert.equal(pendingAfterCleanupFailure.status, 200);
      const pendingAfterCleanupFailureItems =
        await pendingAfterCleanupFailure.json() as Array<{ id: string }>;
      assert.ok(pendingAfterCleanupFailureItems.some((item) => item.id === cleanupFailureId),
        "the owner can still see an old pending row when automatic cleanup fails");
      assert.equal(
        (await db.select({ id: documentAttachments.id }).from(documentAttachments)
          .where(and(eq(documentAttachments.userId, apiUserId), eq(documentAttachments.id, cleanupFailureId)))).length,
        1,
      );

      const expiredViaListId = randomUUID();
      const expiredViaListPath = `${process.env.PRIVATE_OBJECT_DIR}/documents/${expiredViaListId}`;
      await db.insert(documentAttachments).values({
        userId: apiUserId, id: expiredViaListId, entityKind: "opportunity", entityId: apiOpportunityId,
        fileName: "expired-via-list.pdf", category: "invoice", documentDate: "2026-10-14",
        description: "", mimeType: "application/pdf", fileSize: pdfBytes.length,
        objectPath: expiredViaListPath, status: "pending",
        createdAt: new Date(Date.now() - PENDING_DOCUMENT_RETENTION_MS - 60_000),
      });
      await writeFile(path.join(testStorageDir, `${expiredViaListId}.bin`), pdfBytes);
      assert.equal((await apiRequest(`${base}/documents/pending`)).status, 200);
      assert.deepEqual(
        await db.select({ id: documentAttachments.id }).from(documentAttachments)
          .where(and(eq(documentAttachments.userId, apiUserId), eq(documentAttachments.id, expiredViaListId))),
        [],
        "the pending-list endpoint performs cleanup only after explicit opt-in",
      );
      assert.equal((await readdir(testStorageDir)).includes(`${expiredViaListId}.bin`), false,
        "enabled pending-list cleanup removes the expired private object");

      const expiredFinalizeId = randomUUID();
      const expiredFinalizePath = `${process.env.PRIVATE_OBJECT_DIR}/documents/${expiredFinalizeId}`;
      await db.insert(documentAttachments).values({
        userId: apiUserId, id: expiredFinalizeId, entityKind: "opportunity", entityId: apiOpportunityId,
        fileName: "expired-finalize.pdf", category: "invoice", documentDate: "2026-10-14",
        description: "", mimeType: "application/pdf", fileSize: pdfBytes.length,
        objectPath: expiredFinalizePath, status: "pending",
        createdAt: new Date(Date.now() - PENDING_DOCUMENT_RETENTION_MS - 60_000),
      });
      await writeFile(path.join(testStorageDir, `${expiredFinalizeId}.bin`), pdfBytes);
      const expiredFinalizeResponse = await apiRequest(`${base}/documents/${expiredFinalizeId}/finalize`, ownerCookie, {
        method: "POST",
        body: JSON.stringify({}),
      });
      assert.equal(expiredFinalizeResponse.status, 410,
        "explicitly enabled retention removes an expired upload when its owner retries verification");
      assert.deepEqual(
        await db.select({ id: documentAttachments.id }).from(documentAttachments)
          .where(and(eq(documentAttachments.userId, apiUserId), eq(documentAttachments.id, expiredFinalizeId))),
        [],
      );
      assert.equal((await readdir(testStorageDir)).includes(`${expiredFinalizeId}.bin`), false);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    await db.delete(documentAttachments).where(inArray(documentAttachments.userId, [uidA, uidB, ...apiUserIds]));
    await db.delete(workRecords).where(inArray(workRecords.userId, [uidA, uidB, ...apiUserIds]));
    await db.delete(authSessions).where(inArray(authSessions.userId, apiUserIds));
    await db.delete(authUsers).where(inArray(authUsers.id, apiUserIds));
    await rm(testStorageDir, { recursive: true, force: true });
    await pool.end();
  }

  console.log("Document validation, account isolation, and unauthenticated access checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
