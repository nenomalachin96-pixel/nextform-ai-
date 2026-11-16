import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { NextFunction, Request, Response } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { apiKeys, db, domainEvents, pool } from "@workspace/db";
import { getAiModel } from "../src/lib/aiModels";
import { AGENT_ACTIONS, validateAllowedActions } from "../src/lib/agentActions";
import { parseOutputSchema, validateStructuredOutput } from "../src/lib/structuredOutput";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  validateWebhookTarget,
  webhookWorkerEnabled,
} from "../src/lib/webhookDelivery";
import { externalApiRouter } from "../src/routes/developer-api";

function response() {
  const state = { status: 200, body: undefined as any };
  const res = {
    status(code: number) { state.status = code; return res; },
    json(body: unknown) { state.body = body; return res; },
  } as unknown as Response;
  return { state, res };
}

async function eventRequest(token: string) {
  const layer = externalApiRouter.stack.find((entry: any) =>
    entry.route?.path === "/v1/events" && entry.route?.methods.get);
  assert.ok(layer, "GET /v1/events handler exists");
  const { state, res } = response();
  const req = {
    get: (name: string) => name.toLowerCase() === "authorization" ? `Bearer ${token}` : undefined,
    query: { limit: "20" },
    params: {},
    body: {},
  } as unknown as Request;
  await layer.route.stack[0].handle(req, res, (() => {}) as NextFunction);
  return state;
}

async function main() {
  process.env.SESSION_SECRET = "unit-test-only-session-secret-with-enough-entropy";
  assert.equal(getAiModel("gpt-5-mini")?.tokenParameter, "max_completion_tokens");
  assert.ok(AGENT_ACTIONS.every((action) => action.requiresConfirmation));
  assert.deepEqual(validateAllowedActions(["crm.opportunity.create"]), ["crm.opportunity.create"]);
  assert.throws(() => validateAllowedActions(["email.send"]), { code: "AGENT_ACTION_UNAVAILABLE" });
  assert.equal(webhookWorkerEnabled({ NODE_ENV: "development" } as NodeJS.ProcessEnv), false,
    "development must not deliver queued webhooks unless explicitly opted in");
  assert.equal(webhookWorkerEnabled({
    NODE_ENV: "development", NEXTFORM_ENABLE_WEBHOOK_WORKER: "1",
  } as NodeJS.ProcessEnv), true, "development webhook delivery is an explicit opt-in");
  assert.equal(webhookWorkerEnabled({ NODE_ENV: "production" } as NodeJS.ProcessEnv), true,
    "the production webhook worker behavior is preserved");
  assert.equal(webhookWorkerEnabled({
    NODE_ENV: "production", NEXTFORM_ENABLE_WEBHOOK_WORKER: "0",
  }), false, "an explicit off switch prevents production webhook dispatch");
  assert.equal(webhookWorkerEnabled({ NODE_ENV: "test" } as NodeJS.ProcessEnv), false,
    "tests never start background webhook delivery");

  const schema = parseOutputSchema(JSON.stringify({
    type: "object",
    properties: {
      company: { type: "string", maxLength: 100 },
      score: { type: "integer", minimum: 0, maximum: 100 },
    },
    required: ["company", "score"],
    additionalProperties: false,
  }));
  assert.ok(schema);
  assert.equal(
    validateStructuredOutput(schema, '{"company":"Example","score":75}'),
    '{"company":"Example","score":75}',
  );
  assert.throws(() => validateStructuredOutput(schema, '{"company":"Example","score":101}'), {
    code: "AI_OUTPUT_SCHEMA_INVALID",
  });
  assert.throws(() => parseOutputSchema('{"type":"object","properties":{},"required":[]}'), {
    code: "AI_SCHEMA_STRICT_REQUIRED",
  });

  const signingSecret = `nfw_${randomBytes(24).toString("base64url")}`;
  const encrypted = encryptWebhookSecret(signingSecret);
  assert.ok(!encrypted.ciphertext.includes(signingSecret));
  assert.equal(decryptWebhookSecret(encrypted.ciphertext, encrypted.iv, encrypted.tag), signingSecret);
  await assert.rejects(validateWebhookTarget("https://127.0.0.1/hook"), {
    code: "WEBHOOK_URL_BLOCKED",
  });
  await assert.rejects(validateWebhookTarget("http://example.com/hook"), {
    code: "WEBHOOK_URL_BLOCKED",
  });

  const ownerA = `ai-platform-a-${randomUUID()}`;
  const ownerB = `ai-platform-b-${randomUUID()}`;
  const token = `nfa_live_${randomBytes(32).toString("base64url")}`;
  const limitedToken = `nfa_live_${randomBytes(32).toString("base64url")}`;
  const keyId = randomUUID();
  const limitedKeyId = randomUUID();
  const eventA = randomUUID();
  const eventB = randomUUID();
  let apiServer: Server | undefined;
  try {
    await db.insert(apiKeys).values({
      id: keyId,
      userId: ownerA,
      name: "isolated test key",
      keyHash: createHash("sha256").update(token).digest("hex"),
      keyPrefix: token.slice(0, 16),
      scopes: ["events:read"],
    });
    await db.insert(apiKeys).values({
      id: limitedKeyId,
      userId: ownerA,
      name: "isolated limited-scope key",
      keyHash: createHash("sha256").update(limitedToken).digest("hex"),
      keyPrefix: limitedToken.slice(0, 16),
      scopes: ["leads:read"],
    });
    await db.insert(domainEvents).values([
      {
        id: eventA,
        userId: ownerA,
        eventType: "lead.created",
        entityType: "opportunity",
        entityId: randomUUID(),
        payload: { resourceId: randomUUID() },
      },
      {
        id: eventB,
        userId: ownerB,
        eventType: "lead.created",
        entityType: "opportunity",
        entityId: randomUUID(),
        payload: { resourceId: randomUUID() },
      },
    ]);
    const responseA = await eventRequest(token);
    assert.equal(responseA.status, 200);
    assert.deepEqual(responseA.body.items.map((event: { id: string }) => event.id), [eventA]);
    assert.ok(!JSON.stringify(responseA.body).includes(token));
    await assert.rejects(eventRequest(limitedToken), (error: unknown) => {
      const apiError = error as { status?: number; code?: string };
      return apiError.status === 403 && apiError.code === "API_SCOPE_REQUIRED";
    }, "Valid API keys without events:read receive 403");

    process.env.NODE_ENV = "test";
    const { default: app } = await import("../src/app");
    apiServer = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      apiServer!.once("listening", resolve);
      apiServer!.once("error", reject);
    });
    const address = apiServer.address();
    assert.ok(address && typeof address !== "string");
    const apiOrigin = `http://127.0.0.1:${address.port}`;
    assert.equal((await fetch(`${apiOrigin}/api/v1/events`)).status, 401,
      "The external events endpoint rejects requests without an API key");
    const forbidden = await fetch(`${apiOrigin}/api/v1/events`, {
      headers: { Authorization: `Bearer ${limitedToken}` },
    });
    assert.equal(forbidden.status, 403, "A valid API key without events:read receives HTTP 403");
    assert.equal((await forbidden.json() as { error?: string }).error, "API_SCOPE_REQUIRED");

    await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, keyId));
    await assert.rejects(eventRequest(token), { code: "API_KEY_INVALID" });
    const revoked = await fetch(`${apiOrigin}/api/v1/events`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(revoked.status, 401, "Revoked API keys receive HTTP 401");
  } finally {
    if (apiServer) {
      apiServer.closeAllConnections();
      await new Promise<void>((resolve) => apiServer!.close(() => resolve()));
    }
    await db.delete(domainEvents).where(inArray(domainEvents.userId, [ownerA, ownerB]));
    await db.delete(apiKeys).where(and(inArray(apiKeys.id, [keyId, limitedKeyId]), eq(apiKeys.userId, ownerA)));
    await pool.end();
  }
  console.log("AI platform safety tests passed, including revoked-key 401 and insufficient-scope 403.");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
