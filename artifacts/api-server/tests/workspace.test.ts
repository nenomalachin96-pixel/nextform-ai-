import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { agentChatMessages, db, pool, socialAccounts, socialQueueItems, workRecords, workSettings, workUsage } from "@workspace/db";
import { saveRecord, records, record, validateInput } from "../src/lib/workspace";
import { csvOpportunities } from "../src/lib/csvImport";
import { privateAccess } from "../src/middlewares/privateAccess";
import recordsRouter from "../src/routes/records";
import backupRouter from "../src/routes/backup";
import connectionsRouter from "../src/routes/connections";
import agentChatRouter from "../src/routes/agent-chat";
import socialRouter from "../src/routes/social";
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
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_PROVIDER;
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

    delete process.env.OPENAI_API_KEY;
    delete process.env.AI_PROVIDER;
    const config = (await invoke(connectionsRouter, "/settings", "get", a)).body;
    assert.equal(config.configured, false);
    assert.equal(config.providerMode, "unavailable");
    assert.equal(config.requests, 0);
    const providerFetch = globalThis.fetch;
    let externalCalls = 0;
    globalThis.fetch = async () => { externalCalls++; throw new Error("External requests forbidden in this test"); };
    try {
      await assert.rejects(() => invoke(connectionsRouter, "/connection/test", "post", a), { code: "OPENAI_NOT_CONFIGURED" });
      await assert.rejects(() => invoke(connectionsRouter, "/ai/run", "post", a, { recordId: id, message: "test" }), { code: "OPENAI_NOT_CONFIGURED" });
      assert.equal(externalCalls, 0, "Unconfigured connection and model tests must never call a provider");
    } finally {
      globalThis.fetch = providerFetch;
    }

    process.env.NODE_ENV = "development";
    process.env.AI_PROVIDER = "mock";
    const mockConfig = (await invoke(connectionsRouter, "/settings", "get", a)).body;
    assert.equal(mockConfig.configured, false);
    assert.equal(mockConfig.providerMode, "development_mock");
    const mockReply = await invoke(connectionsRouter, "/ai/run", "post", a, { recordId: id, message: "Try explicit dev fallback" });
    assert.match(mockReply.body.content, /^\[SVILUPPO MOCK\]/);
    assert.equal(externalCalls, 0, "The explicit development provider must not make external calls");
    assert.equal((await db.select().from(workUsage).where(eq(workUsage.userId, a))).length, 0,
      "Simulated provider calls must not be recorded as real token usage");
    delete process.env.AI_PROVIDER;
    process.env.NODE_ENV = "test";

    const agent = await saveRecord(a, {
      kind: "agent", title: "Persistent chat fixture",
      content: "Follow the agent instructions.",
      context: "Reference context fixture.",
      constraints: "Keep responses concise.",
      agentType: "conversational",
    });
    const opened = await invoke(agentChatRouter, "/agents/:agentId/chat", "post", a, {}, { agentId: agent.id });
    assert.equal(opened.body.agentId, agent.id);
    assert.deepEqual(opened.body.messages, []);
    const reopened = await invoke(agentChatRouter, "/agents/:agentId/chat", "post", a, {}, { agentId: agent.id });
    assert.equal(reopened.body.agentId, agent.id, "Opening an agent chat is idempotent");
    await assert.rejects(() => invoke(agentChatRouter, "/agents/:agentId/chat", "get", b, {}, { agentId: agent.id }), { code: "NOT_FOUND" });
    await assert.rejects(() => invoke(agentChatRouter, "/agents/:agentId/chat", "post", b, {}, { agentId: agent.id }), { code: "NOT_FOUND" });
    await assert.rejects(() => invoke(agentChatRouter, "/agents/:agentId/chat/messages", "post", a, { content: "   " }, { agentId: agent.id }), { code: "MESSAGE_REQUIRED" });
    await assert.rejects(() => invoke(agentChatRouter, "/agents/:agentId/chat/messages", "post", a, { content: "Blocked without provider" }, { agentId: agent.id }), { code: "OPENAI_NOT_CONFIGURED" });
    assert.equal(externalCalls, 0);
    assert.equal((await db.select().from(agentChatMessages).where(eq(agentChatMessages.agentId, agent.id))).length, 0,
      "Unconfigured sends must not persist chat messages");

    process.env.OPENAI_API_KEY = "test-only-not-a-real-key";
    await db.update(workSettings).set({ model: "verification-model", maxTokens: 256 }).where(eq(workSettings.userId, a));
    const realFetch = globalThis.fetch;
    const requests: Array<{ url: string; body: any }> = [];
    globalThis.fetch = async (input, init) => {
      externalCalls++;
      requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({
        choices: [{ message: { content: `Verified reply ${requests.length}` } }],
        usage: { prompt_tokens: 11, completion_tokens: 3 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    try {
      const testResult = await invoke(connectionsRouter, "/connection/test", "post", a);
      assert.equal(testResult.body.status, "success");
      assert.ok(Number.isFinite(Date.parse(testResult.body.testedAt)));
      assert.equal("content" in testResult.body, false, "The test endpoint must not return model output");
      assert.equal(requests[0].body.model, "verification-model");
      assert.equal(requests[0].body.max_completion_tokens, 16);
      assert.deepEqual(requests[0].body.messages, [{ role: "user", content: "Reply OK." }]);
      const testState = (await invoke(connectionsRouter, "/settings", "get", a)).body;
      assert.match(testState.lastTest, /^ok:/);
      assert.equal(testState.lastTestError, null);

      const firstTurn = await invoke(agentChatRouter, "/agents/:agentId/chat/messages", "post", a, {
        content: "First persistent message",
      }, { agentId: agent.id });
      assert.equal(firstTurn.body.userMessage.content, "First persistent message");
      assert.equal(firstTurn.body.assistantMessage.content, "Verified reply 2");
      assert.equal(requests[1].body.max_completion_tokens, 256);
      assert.equal(requests[1].body.messages[0].role, "system");
      assert.match(requests[1].body.messages[0].content, /Follow the agent instructions/);
      assert.match(requests[1].body.messages[0].content, /Keep responses concise/);
      assert.match(requests[1].body.messages[0].content, /Reference context fixture/);
      const secondTurn = await invoke(agentChatRouter, "/agents/:agentId/chat/messages", "post", a, {
        content: "Second persistent message",
      }, { agentId: agent.id });
      assert.equal(secondTurn.body.assistantMessage.content, "Verified reply 3");
      assert.equal(requests[2].body.messages.at(-1).content, "Second persistent message");
      assert.ok(requests[2].body.messages.some((message: { content: string }) => message.content === "Verified reply 2"),
        "The next model request includes persisted conversation history");
      const history = await invoke(agentChatRouter, "/agents/:agentId/chat", "get", a, {}, { agentId: agent.id });
      assert.equal(history.body.messages.length, 4);
      assert.equal(history.body.isProcessing, false);

      globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: "rate limited" } }), {
        status: 429, headers: { "Content-Type": "application/json" },
      });
      await assert.rejects(() => invoke(connectionsRouter, "/connection/test", "post", a), { code: "OPENAI_QUOTA_OR_RATE" });
      const failedTestState = (await invoke(connectionsRouter, "/settings", "get", a)).body;
      assert.match(failedTestState.lastTest, /^error:/);
      assert.equal(failedTestState.lastTestError, "OPENAI_QUOTA_OR_RATE");
      assert.notEqual(failedTestState.lastTestError, "rate limited",
        "Only a sanitized error code may be persisted from the provider response");
      await assert.rejects(() => invoke(agentChatRouter, "/agents/:agentId/chat/messages", "post", a, {
        content: "Failure is also persisted",
      }, { agentId: agent.id }), { code: "OPENAI_QUOTA_OR_RATE" });
      const afterFailure = await invoke(agentChatRouter, "/agents/:agentId/chat", "get", a, {}, { agentId: agent.id });
      assert.equal(afterFailure.body.messages.at(-1).status, "failed");
      assert.equal(afterFailure.body.messages.at(-1).content, "OPENAI_QUOTA_OR_RATE");
    } finally {
      globalThis.fetch = providerFetch;
      delete process.env.OPENAI_API_KEY;
    }

    const tools = await saveRecord(a, { kind: "agent", title: "Tools disabled", agentType: "tools" });
    await assert.rejects(() => invoke(connectionsRouter, "/ai/run", "post", a, { recordId: tools.id, message: "send" }), { code: "TOOLS_NOT_CONNECTED" });
    await assert.rejects(() => invoke(agentChatRouter, "/agents/:agentId/chat", "post", a, {}, { agentId: tools.id }), { code: "TOOLS_NOT_CONNECTED" });
    await invoke(connectionsRouter, "/settings", "put", a, { language: "es", model: "gpt-5-mini", maxTokens: 512 });
    assert.equal((await invoke(connectionsRouter, "/settings", "get", a)).body.language, "es");
    assert.equal((await invoke(connectionsRouter, "/settings", "get", b)).body.language, "it");
    await invoke(recordsRouter, "/records/:id", "delete", a, {}, { id: tools.id });
    await assert.rejects(() => record(a, tools.id), { code: "NOT_FOUND" });

    assert.ok(socialRouter.stack.some((layer: any) => layer.handle === privateAccess),
      "Social API routes remain behind the existing private-access middleware");
    const socialDraft = await saveRecord(a, {
      kind: "draft", title: "Social queue fixture", content: "Private draft body for queue linkage",
    });
    const socialConnections = await invoke(socialRouter, "/social/connections", "get", a);
    assert.deepEqual(socialConnections.body.map((connection: any) => [connection.platform, connection.status]), [
      ["instagram", "not_connected"], ["tiktok", "not_connected"],
    ]);
    assert.ok(socialConnections.body.every((connection: any) => connection.metrics === null && connection.accounts.length === 0));
    assert.equal((await db.select().from(socialAccounts).where(eq(socialAccounts.userId, a))).length, 0,
      "Unconfigured providers must not create demo accounts or metrics");
    await assert.rejects(() => invoke(socialRouter, "/social/connections/:platform/sync", "post", a, {}, { platform: "instagram" }),
      { code: "SOCIAL_PROVIDER_NOT_CONFIGURED" });
    assert.equal((await db.select().from(socialAccounts).where(eq(socialAccounts.userId, a))).length, 0);

    const scheduledAt = "2026-11-03T15:30:00.000Z";
    const queued = await invoke(socialRouter, "/social/queue", "post", a, {
      draftId: socialDraft.id, platform: "instagram", scheduledAt,
    });
    assert.equal(queued.status, 201);
    assert.equal(queued.body.draftId, socialDraft.id);
    assert.equal(queued.body.status, "scheduled");
    assert.equal(queued.body.accountId, null);
    assert.equal("content" in queued.body, false, "Social queue stores a reference, not a copy of draft content");
    const queueRow = (await db.select().from(socialQueueItems).where(eq(socialQueueItems.id, queued.body.id)))[0];
    assert.equal(queueRow.draftId, socialDraft.id);
    assert.equal(queueRow.accountId, null);
    assert.equal((await invoke(socialRouter, "/social/queue", "get", b)).body.length, 0,
      "Queue reads are scoped to the authenticated user");
    await assert.rejects(() => invoke(socialRouter, "/social/queue", "post", b, {
      draftId: socialDraft.id, platform: "instagram",
    }), { code: "NOT_FOUND" });
    await assert.rejects(() => invoke(socialRouter, "/social/queue/:itemId", "put", b,
      { scheduledAt: null }, { itemId: queued.body.id }), { code: "NOT_FOUND" });
    await assert.rejects(() => invoke(socialRouter, "/social/queue/:itemId/publish", "post", a,
      { confirmed: false }, { itemId: queued.body.id }), { code: "MANUAL_CONFIRMATION_REQUIRED" });
    await assert.rejects(() => invoke(socialRouter, "/social/queue/:itemId/publish", "post", a,
      { confirmed: true }, { itemId: queued.body.id }), { code: "SOCIAL_ACCOUNT_NOT_CONNECTED" });
    assert.equal((await db.select().from(socialQueueItems).where(eq(socialQueueItems.id, queued.body.id)))[0].status, "scheduled",
      "A blocked publish attempt does not change queue state");
    const rescheduled = await invoke(socialRouter, "/social/queue/:itemId", "put", a,
      { scheduledAt: null }, { itemId: queued.body.id });
    assert.equal(rescheduled.body.status, "draft");
    assert.equal(rescheduled.body.scheduledAt, null);
    assert.equal((await invoke(socialRouter, "/social/queue/:itemId", "delete", a, {}, { itemId: queued.body.id })).status, 204);
    console.log("PASS: workspace/chat, explicit dev fallback, connection state, private social queue, manual publish guard, and user isolation.");
  } finally {
    await db.delete(socialQueueItems).where(inArray(socialQueueItems.userId, [a, b]));
    await db.delete(socialAccounts).where(inArray(socialAccounts.userId, [a, b]));
    await db.delete(workUsage).where(inArray(workUsage.userId, [a, b]));
    await db.delete(workRecords).where(inArray(workRecords.userId, [a, b]));
    await db.delete(workSettings).where(inArray(workSettings.userId, [a, b]));
    delete process.env.OPENAI_API_KEY;
    delete process.env.AI_PROVIDER;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    await pool.end();
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
