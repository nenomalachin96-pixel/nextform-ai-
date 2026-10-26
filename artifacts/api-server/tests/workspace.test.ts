import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db, pool, workRecords, workSettings, workUsage } from "@workspace/db";
import { saveRecord, records, record, validateInput } from "../src/lib/workspace";
import { csvOpportunities } from "../src/lib/csvImport";
import { privateAccess } from "../src/middlewares/privateAccess";
import recordsRouter from "../src/routes/records";
import backupRouter from "../src/routes/backup";
import connectionsRouter from "../src/routes/connections";
import type { Request, Response, NextFunction } from "express";

// Test identities exist only in these direct-handler fixtures, never in the application middleware.
function request(uid: string | null, body: unknown = {}, params: object = {}, query: object = {}): Request {
  return {
    auth: Object.assign(() => ({ userId: uid, tokenType: "session_token", isAuthenticated: !!uid }), {
      [Symbol.for("@clerk/express.auth")]: true,
    }),
    body, params, query, method: "POST", get: () => undefined,
  } as unknown as Request;
}
function response() {
  const state = { status: 200, body: undefined as any };
  const res = {
    status(code: number) { state.status = code; return res; },
    json(body: unknown) { state.body = body; return res; },
    sendStatus(code: number) { state.status = code; return res; },
  } as unknown as Response;
  return { state, res };
}
async function invoke(router: any, path: string, method: string, uid: string, body?: unknown, params?: object, query?: object) {
  const layer = router.stack.find((l: any) => l.route?.path === path && l.route?.methods[method]);
  assert.ok(layer, `${method} ${path} handler exists`);
  const { res, state } = response();
  await layer.route.stack[0].handle(request(uid, body, params, query), res, (() => {}) as NextFunction);
  return state;
}

async function main() {
  const a = `verification-a-${randomUUID()}`, b = `verification-b-${randomUUID()}`;
  try {
    let nextCalled = false;
    const unauth = response();
    privateAccess(request(null), unauth.res, () => { nextCalled = true; });
    assert.equal(unauth.state.status, 401);
    assert.equal(nextCalled, false);

    const create = await invoke(recordsRouter, "/records", "post", a, { kind: "prompt", title: "Verification prompt", content: "Version one" });
    assert.equal(create.status, 201);
    const id = create.body.id;
    assert.equal((await record(a, id)).content, "Version one");
    await assert.rejects(() => record(b, id), { code: "NOT_FOUND" });
    const update = await invoke(recordsRouter, "/records/:id", "put", a, { kind: "prompt", title: "Updated prompt", content: "Version two" }, { id });
    assert.equal(update.body.versions.length, 2);
    assert.equal((await record(a, id)).title, "Updated prompt");
    await assert.rejects(() => invoke(recordsRouter, "/records/:id", "put", b, { kind: "prompt", title: "Intrusion" }, { id }), { code: "NOT_FOUND" });
    await assert.rejects(() => invoke(recordsRouter, "/records/:id", "delete", b, {}, { id }), { code: "NOT_FOUND" });
    assert.equal((await records(b)).length, 0);
    assert.equal((await invoke(recordsRouter, "/records", "get", a, {}, {}, { search: "Updated" })).body.length, 1);
    const client = await saveRecord(a, { kind: "client", title: "Verification client" });
    await saveRecord(a, { kind: "project", title: "Verification project", clientId: client.id, dueDate: "2026-12-01", status: "active" });
    await assert.rejects(() => saveRecord(b, { kind: "project", title: "Wrong client", clientId: client.id }), { code: "INVALID_REFERENCE" });
    await assert.rejects(() => invoke(recordsRouter, "/records/:id", "delete", a, {}, { id: client.id }), { code: "RECORD_IN_USE" });
    assert.throws(() => validateInput({ kind: "project", title: "Bad date", dueDate: "2026-02-30" }, []), { code: "INVALID_DATE" });

    // Synthetic test-only domains are deliberately never seeded into user archives.
    const csv = 'title,source,website,sector,area,status,nextStep\n"Verification, Inc",manual fixture,https://fixture.invalid,testing,Test,new,Review\nVerification duplicate,manual fixture,https://www.fixture.invalid,testing,Test,new,Review';
    assert.equal(csvOpportunities(csv).length, 2);
    const imported = await invoke(backupRouter, "/opportunities/import", "post", a, { csv });
    assert.deepEqual(imported.body, { imported: 1, skipped: 1 });
    assert.deepEqual((await invoke(backupRouter, "/opportunities/import", "post", a, { csv })).body, { imported: 0, skipped: 2 });
    const count = (await records(a)).length;
    await assert.rejects(() => invoke(backupRouter, "/opportunities/import", "post", a, {
      csv: "title,source,website\nGood,manual,https://another.invalid\nBad,,https://bad.invalid",
    }), { code: "SOURCE_REQUIRED" });
    assert.equal((await records(a)).length, count, "CSV validation failure rolls back all rows");
    const backup = (await invoke(backupRouter, "/backup", "get", a)).body;
    assert.equal(backup.schemaVersion, 1);
    assert.ok(!JSON.stringify(backup).includes("userId"));
    assert.ok(!JSON.stringify(backup).includes("API_KEY"));
    await assert.rejects(() => invoke(backupRouter, "/backup", "post", b, { ...backup, schemaVersion: 999 }));
    assert.equal((await records(b)).length, 0, "Invalid backup makes no writes");
    const restored = await invoke(backupRouter, "/backup", "post", b, backup);
    assert.equal(restored.body.imported, backup.records.length);
    assert.equal((await record(b, id)).content, "Version two");
    await saveRecord(b, { kind: "prompt", title: "B independent", content: "B data" }, id);
    assert.equal((await record(a, id)).content, "Version two", "Same backup ids remain user-scoped");

    const config = (await invoke(connectionsRouter, "/settings", "get", a)).body;
    assert.equal(config.configured, false);
    assert.equal(config.requests, 0);
    const realFetch = globalThis.fetch;
    let externalCalls = 0;
    globalThis.fetch = async () => { externalCalls++; throw new Error("External requests forbidden in this test"); };
    try {
      await assert.rejects(() => invoke(connectionsRouter, "/connection/test", "post", a), { code: "OPENAI_NOT_CONFIGURED" });
      await assert.rejects(() => invoke(connectionsRouter, "/ai/run", "post", a, { recordId: id, message: "test" }), { code: "OPENAI_NOT_CONFIGURED" });
      assert.equal(externalCalls, 0, "Unconfigured connection and model tests must never call a provider");
    } finally {
      globalThis.fetch = realFetch;
    }
    const tools = await saveRecord(a, { kind: "agent", title: "Tools disabled", agentType: "tools" });
    await assert.rejects(() => invoke(connectionsRouter, "/ai/run", "post", a, { recordId: tools.id, message: "send" }), { code: "TOOLS_NOT_CONNECTED" });
    await invoke(connectionsRouter, "/settings", "put", a, { language: "es", model: "gpt-5-mini", maxTokens: 512 });
    assert.equal((await invoke(connectionsRouter, "/settings", "get", a)).body.language, "es");
    assert.equal((await invoke(connectionsRouter, "/settings", "get", b)).body.language, "it");
    await invoke(recordsRouter, "/records/:id", "delete", a, {}, { id: tools.id });
    await assert.rejects(() => record(a, tools.id), { code: "NOT_FOUND" });
    console.log("PASS: authentication gate, user isolation, CRUD, versions, relationships, search, deduplication, atomic CSV import, validated backup restore, settings, unconfigured AI and disabled tools.");
  } finally {
    await db.delete(workUsage).where(inArray(workUsage.userId, [a, b]));
    await db.delete(workRecords).where(inArray(workRecords.userId, [a, b]));
    await db.delete(workSettings).where(inArray(workSettings.userId, [a, b]));
    await pool.end();
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
