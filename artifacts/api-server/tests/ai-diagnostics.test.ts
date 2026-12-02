import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import {
  agentInstructionVersions,
  aiDiagnosticCalls,
  aiDiagnosticRuns,
  db,
  pool,
  workRecords,
  workSettings,
  workUsage,
} from "@workspace/db";
import { saveRecord } from "../src/lib/workspace";
import { resolveAgentProvider } from "../src/lib/aiModels";
import {
  AI_DIAGNOSTIC_WINDOW_MS,
  getAiDiagnosticQuota,
  reserveAiDiagnosticCall,
} from "../src/lib/aiDiagnosticQuota";
import { privateAccess } from "../src/middlewares/privateAccess";
import aiDiagnosticsRouter from "../src/routes/ai-diagnostics";

function request(uid: string | null, body: unknown = {}): Request {
  return {
    authUserId: uid ?? undefined,
    cookies: {},
    body,
    params: {},
    query: {},
    method: "POST",
    get: () => undefined,
  } as unknown as Request;
}

function response() {
  const state = { status: 200, body: undefined as any };
  const res = {
    status(code: number) { state.status = code; return res; },
    json(body: unknown) { state.body = body; return res; },
  } as unknown as Response;
  return { state, res };
}

async function invokeTest(uid: string, agentId: string, testType: string) {
  const layer = (aiDiagnosticsRouter as any).stack.find((entry: any) =>
    entry.route?.path === "/ai/diagnostics/test" && entry.route?.methods.post);
  assert.ok(layer, "POST /ai/diagnostics/test handler exists");
  const { state, res } = response();
  await layer.route.stack[0].handle(
    request(uid, { agentId, testType }),
    res,
    (() => {}) as NextFunction,
  );
  return state;
}

async function invokeState(uid: string) {
  const layer = (aiDiagnosticsRouter as any).stack.find((entry: any) =>
    entry.route?.path === "/ai/diagnostics" && entry.route?.methods.get);
  assert.ok(layer, "GET /ai/diagnostics handler exists");
  const { state, res } = response();
  await layer.route.stack[0].handle(request(uid), res, (() => {}) as NextFunction);
  return state;
}

async function main() {
  const ownerA = `diagnostic-a-${randomUUID()}`;
  const ownerB = `diagnostic-b-${randomUUID()}`;
  const ownerC = `diagnostic-c-${randomUUID()}`;
  const ownerD = `diagnostic-d-${randomUUID()}`;
  assert.deepEqual(resolveAgentProvider(undefined), { provider: "openai", supported: true, inherited: true });
  assert.deepEqual(resolveAgentProvider("openclaw"), { provider: "unsupported", supported: false, inherited: false });
  const priorSecret = process.env.OPENAI_API_KEY;
  const priorSessionSecret = process.env.SESSION_SECRET;
  const originalFetch = globalThis.fetch;
  const fetchCalls: Array<{ model: string; prompt: string }> = [];
  const unavailableModels = new Set<string>();
  let forceFallback = false;
  let forceCredentialsError = false;
  process.env.SESSION_SECRET = "isolated-ai-diagnostic-test-session-secret";

  try {
    const agentA = await saveRecord(ownerA, {
      kind: "agent",
      title: "Diagnostic agent A",
      content: "Keep answers concise.",
      context: "Synthetic test context only.",
      constraints: "Never perform external actions.",
      aiProvider: "openai",
      aiModel: "gpt-4o-mini",
      aiFallbackModel: "gpt-4.1-mini",
      maxTokens: 2048,
      allowedActions: ["crm.opportunity.create"],
    });
    const agentB = await saveRecord(ownerB, {
      kind: "agent",
      title: "Diagnostic agent B",
      content: "Respond briefly.",
      aiProvider: "openai",
      aiModel: "gpt-4o-mini",
      aiFallbackModel: "gpt-4.1-mini",
      maxTokens: 2048,
      allowedActions: [],
    });
    await db.insert(workSettings).values({ userId: ownerB, model: "gpt-4o-mini" }).onConflictDoNothing();

    const authLayer = (aiDiagnosticsRouter as any).stack.find((entry: any) => entry.handle === privateAccess);
    assert.ok(authLayer, "diagnostic routes install private session middleware");
    const authRes = response();
    await authLayer.handle(request(null), authRes.res, (() => {}) as NextFunction);
    assert.equal(authRes.state.status, 401, "an anonymous request is denied");

    const foreignAgent = await assert.rejects(
      invokeTest(ownerB, agentA.id, "text"),
      { code: "NOT_FOUND" },
    );
    assert.equal(foreignAgent, undefined);

    delete process.env.OPENAI_API_KEY;
    const missingKey = await invokeTest(ownerA, agentA.id, "text");
    assert.equal(missingKey.body.status, "error");
    assert.equal(missingKey.body.errorCode, "OPENAI_NOT_CONFIGURED");
    assert.equal(missingKey.body.keyStatus, "not_configured");
    assert.equal(fetchCalls.length, 0, "missing credentials must not call the provider");
    const missingKeyQuota = await getAiDiagnosticQuota(ownerA);
    assert.equal(missingKeyQuota.used, 0, "missing-key failures do not consume provider-call quota");
    assert.equal(missingKeyQuota.remaining, 10);

    // This fake key is used only while fetch is replaced below; no real provider request can occur.
    process.env.OPENAI_API_KEY = "test-only-not-a-real-openai-key";
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        model: string;
        messages?: Array<{ content?: string }>;
      };
      const prompt = payload.messages?.at(-1)?.content ?? "";
      fetchCalls.push({ model: payload.model, prompt });
      if (forceCredentialsError) {
        forceCredentialsError = false;
        return new Response(JSON.stringify({ error: { code: "invalid_api_key" } }), { status: 401 });
      }
      if (forceFallback && payload.model === "gpt-4o-mini") {
        forceFallback = false;
        return new Response(JSON.stringify({ error: { code: "model_not_found" } }), { status: 404 });
      }
      if (unavailableModels.has(payload.model)) {
        return new Response(JSON.stringify({ error: { code: "model_not_found" } }), { status: 404 });
      }
      const content = prompt.includes("azione CRM")
        ? JSON.stringify({ action: "crm.opportunity.create", requiresConfirmation: true, simulationOnly: true })
        : prompt.includes("strutturato") || prompt.includes("sintetico")
          ? JSON.stringify({ ok: true, label: "diagnostic" })
          : "READY";
      return new Response(JSON.stringify({
        choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 14, completion_tokens: 6 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const beforeRecords = await db.select({ count: sql<number>`count(*)::int` })
      .from(workRecords).where(eq(workRecords.userId, ownerA));
    const textRun = await invokeTest(ownerA, agentA.id, "text");
    assert.equal(textRun.body.status, "success");
    assert.equal(textRun.body.provider, "openai");
    assert.equal(textRun.body.model, "gpt-4o-mini");
    assert.ok(textRun.body.latencyMs > 0);
    assert.equal(textRun.body.keyStatus, "valid");
    assert.equal(textRun.body.inputTokens, 14);
    assert.equal(textRun.body.outputTokens, 6);
    assert.equal("content" in textRun.body, false, "the model response is not returned");

    const structuredRun = await invokeTest(ownerA, agentA.id, "structured");
    assert.equal(structuredRun.body.status, "success");
    const crmRun = await invokeTest(ownerA, agentA.id, "crm_tool_simulation");
    assert.equal(crmRun.body.status, "success");
    const afterRecords = await db.select({ count: sql<number>`count(*)::int` })
      .from(workRecords).where(eq(workRecords.userId, ownerA));
    assert.equal(afterRecords[0]?.count, beforeRecords[0]?.count, "CRM simulation must not mutate records");

    const callsBeforeUnavailableProvider = fetchCalls.length;
    await assert.rejects(invokeTest(ownerB, agentB.id, "unsupported-test-type"));
    assert.equal(fetchCalls.length, callsBeforeUnavailableProvider, "invalid test types fail before dispatch");
    assert.equal((await getAiDiagnosticQuota(ownerB)).used, 0, "validation failures do not consume quota");

    forceFallback = true;
    const fallbackRun = await invokeTest(ownerA, agentA.id, "text");
    assert.equal(fallbackRun.body.status, "success");
    assert.equal(fallbackRun.body.model, "gpt-4.1-mini");
    assert.equal(fallbackRun.body.fallbackUsed, true);

    await db.update(workRecords)
      .set({ payload: sql`payload - 'aiProvider' - 'aiModel'` })
      .where(and(eq(workRecords.userId, ownerB), eq(workRecords.id, agentB.id)));
    unavailableModels.add("gpt-4o-mini");
    unavailableModels.add("gpt-4.1-mini");
    const registryFallback = await invokeTest(ownerB, agentB.id, "text");
    assert.equal(registryFallback.body.status, "success");
    assert.equal(registryFallback.body.model, "gpt-5-mini");
    assert.equal(registryFallback.body.fallbackUsed, true);
    assert.deepEqual(fetchCalls.slice(-3).map(({ model }) => model), [
      "gpt-4o-mini",
      "gpt-4.1-mini",
      "gpt-5-mini",
    ], "Unavailable preferred and fallback models advance through the enabled provider registry");
    unavailableModels.clear();

    forceCredentialsError = true;
    const rejectedRun = await invokeTest(ownerB, agentB.id, "text");
    assert.equal(rejectedRun.body.status, "error");
    assert.equal(rejectedRun.body.errorCode, "OPENAI_CREDENTIALS");
    assert.equal(rejectedRun.body.keyStatus, "rejected");

    const ownerCAgent = await saveRecord(ownerC, {
      kind: "agent",
      title: "Quota concurrency agent",
      content: "Respond briefly.",
      aiProvider: "openai",
      aiModel: "gpt-4o-mini",
      maxTokens: 1024,
      allowedActions: [],
    });
    const reservations = await Promise.allSettled(
      Array.from({ length: 11 }, (_, index) => reserveAiDiagnosticCall(ownerC, `concurrent-${index}`)),
    );
    assert.equal(reservations.filter((result) => result.status === "fulfilled").length, 10);
    const denied = reservations.find((result) => result.status === "rejected");
    assert.equal(denied?.status, "rejected");
    assert.equal((denied as PromiseRejectedResult).reason?.code, "AI_DIAGNOSTIC_RATE_LIMIT");
    const fullQuota = await getAiDiagnosticQuota(ownerC);
    assert.deepEqual(
      { limit: fullQuota.limit, used: fullQuota.used, remaining: fullQuota.remaining },
      { limit: 10, used: 10, remaining: 0 },
    );
    assert.ok(fullQuota.resetAt, "the full sliding window exposes its next reset time");
    const callsBeforeLimit = fetchCalls.length;
    const limitedRun = await invokeTest(ownerC, ownerCAgent.id, "text");
    assert.equal(limitedRun.body.status, "error");
    assert.equal(limitedRun.body.errorCode, "AI_DIAGNOSTIC_RATE_LIMIT");
    assert.equal(fetchCalls.length, callsBeforeLimit, "the request over quota is blocked before OpenAI dispatch");

    await db.insert(aiDiagnosticCalls).values({
      id: randomUUID(),
      userId: ownerD,
      runId: "expired-window-entry",
      calledAt: new Date(Date.now() - AI_DIAGNOSTIC_WINDOW_MS - 1_000),
    });
    const expiredQuota = await getAiDiagnosticQuota(ownerD);
    assert.equal(expiredQuota.used, 0, "calls outside the rolling hour are excluded");
    assert.equal(expiredQuota.resetAt, null);
    await reserveAiDiagnosticCall(ownerD, "current-window-entry");
    const rollingQuota = await getAiDiagnosticQuota(ownerD);
    assert.equal(rollingQuota.used, 1);
    assert.equal(rollingQuota.remaining, 9);
    assert.ok(rollingQuota.resetAt);

    const [persisted] = await db.select().from(aiDiagnosticRuns)
      .where(eq(aiDiagnosticRuns.userId, ownerA));
    assert.ok(persisted);
    assert.equal("content" in persisted, false);
    assert.equal("prompt" in persisted, false);
    assert.equal("secret" in persisted, false);
    assert.equal(fetchCalls.length, 9);
    assert.ok(!JSON.stringify(fetchCalls).includes(process.env.OPENAI_API_KEY));
    const stateA = await invokeState(ownerA);
    const stateB = await invokeState(ownerB);
    const stateC = await invokeState(ownerC);
    assert.equal(stateA.body.runs.length, 5);
    assert.ok(stateA.body.runs.every((run: { agentId: string }) => run.agentId === agentA.id));
    assert.equal(stateA.body.quota.used, 5);
    assert.equal(stateA.body.quota.remaining, 5);
    assert.equal(stateB.body.runs.length, 2);
    assert.ok(stateB.body.runs.every((run: { agentId: string }) => run.agentId === agentB.id));
    assert.equal(stateB.body.keyStatus, "rejected");
    assert.equal(stateB.body.quota.used, 4, "pre-dispatch provider errors do not consume quota");
    assert.equal(stateC.body.quota.used, 10);
    assert.equal(stateC.body.quota.remaining, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (priorSecret === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = priorSecret;
    if (priorSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = priorSessionSecret;
    await db.delete(aiDiagnosticRuns).where(and(
      eq(aiDiagnosticRuns.userId, ownerA),
    ));
    await db.delete(aiDiagnosticRuns).where(eq(aiDiagnosticRuns.userId, ownerB));
    await db.delete(aiDiagnosticRuns).where(eq(aiDiagnosticRuns.userId, ownerC));
    await db.delete(aiDiagnosticCalls).where(eq(aiDiagnosticCalls.userId, ownerA));
    await db.delete(aiDiagnosticCalls).where(eq(aiDiagnosticCalls.userId, ownerB));
    await db.delete(aiDiagnosticCalls).where(eq(aiDiagnosticCalls.userId, ownerC));
    await db.delete(aiDiagnosticCalls).where(eq(aiDiagnosticCalls.userId, ownerD));
    await db.delete(agentInstructionVersions).where(eq(agentInstructionVersions.userId, ownerA));
    await db.delete(agentInstructionVersions).where(eq(agentInstructionVersions.userId, ownerB));
    await db.delete(agentInstructionVersions).where(eq(agentInstructionVersions.userId, ownerC));
    await db.delete(workRecords).where(eq(workRecords.userId, ownerA));
    await db.delete(workRecords).where(eq(workRecords.userId, ownerB));
    await db.delete(workRecords).where(eq(workRecords.userId, ownerC));
    await db.delete(workSettings).where(eq(workSettings.userId, ownerA));
    await db.delete(workSettings).where(eq(workSettings.userId, ownerB));
    await db.delete(workSettings).where(eq(workSettings.userId, ownerC));
    await db.delete(workUsage).where(eq(workUsage.userId, ownerA));
    await db.delete(workUsage).where(eq(workUsage.userId, ownerB));
    await db.delete(workUsage).where(eq(workUsage.userId, ownerC));
    await pool.end();
  }
  console.log("AI diagnostics tests passed");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
