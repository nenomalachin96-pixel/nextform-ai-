import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, documentAttachments, pool, workRecords,
} from "@workspace/db";
import { actualDocumentMime, expectedDocumentMime } from "../src/lib/documentValidation";
import documentsRouter from "../src/routes/documents";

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
  try {
    await db.insert(workRecords).values([
      { userId: uidA, id: randomUUID(), kind: "client", payload: { title: "Private client A" } },
      { userId: uidB, id: randomUUID(), kind: "client", payload: { title: "Private client B" } },
    ]);
    const [clientA] = await db.select({ id: workRecords.id }).from(workRecords).where(eq(workRecords.userId, uidA)).limit(1);
    const [clientB] = await db.select({ id: workRecords.id }).from(workRecords).where(eq(workRecords.userId, uidB)).limit(1);
    assert.ok(clientA && clientB);
    const now = new Date();
    await db.insert(documentAttachments).values([
      {
        userId: uidA, id: docA, entityKind: "client", entityId: clientA.id,
        fileName: "a.pdf", category: "invoice", documentDate: "2026-01-01",
        description: "", mimeType: "application/pdf", fileSize: 10,
        objectPath: `/private/documents/${randomUUID()}`, status: "ready", createdAt: now,
      },
      {
        userId: uidB, id: docB, entityKind: "client", entityId: clientB.id,
        fileName: "b.pdf", category: "invoice", documentDate: "2026-01-01",
        description: "", mimeType: "application/pdf", fileSize: 10,
        objectPath: `/private/documents/${randomUUID()}`, status: "ready", createdAt: now,
      },
    ]);
    const visibleToA = await listForUser(uidA);
    assert.deepEqual(visibleToA.map((item) => item.id), [docA]);
    assert.equal(visibleToA[0]?.entityTitle, "Private client A");
    assert.equal(await tryDeleteForUser(uidA, docB), 204, "Another account's document is not addressable by id");
    const otherDocument = await db.select({ id: documentAttachments.id }).from(documentAttachments)
      .where(and(eq(documentAttachments.userId, uidB), eq(documentAttachments.id, docB)));
    assert.equal(otherDocument.length, 1, "Attempted cross-account deletion leaves the owner's document untouched");

    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "document-test-session-secret-with-more-than-32-bytes";
    const { default: app } = await import("../src/app");
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      const base = `http://127.0.0.1:${address.port}/api`;
      const protectedRequests = await Promise.all([
        fetch(`${base}/documents`),
        fetch(`${base}/documents/not-a-real-id/file`),
        fetch(`${base}/documents/not-a-real-id/download`),
        fetch(`${base}/documents`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
        fetch(`${base}/documents/not-a-real-id`, { method: "DELETE" }),
      ]);
      assert.ok(protectedRequests.every((item) => item.status === 401), "Document metadata, upload, preview, download, and delete reject unauthenticated access");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    await db.delete(documentAttachments).where(inArray(documentAttachments.userId, [uidA, uidB]));
    await db.delete(workRecords).where(inArray(workRecords.userId, [uidA, uidB]));
    await pool.end();
  }

  console.log("Document validation, account isolation, and unauthenticated access checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
