import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  agentChatMessages,
  agentChats,
  agentInstructionVersions,
  authSessions,
  authUsers,
  db,
  domainEvents,
  pool,
  workSettings,
  workRecords,
} from "@workspace/db";
import { saveRecord } from "../src/lib/workspace";
import { createOpaqueToken, hashSessionToken } from "../src/lib/internalAuth";

async function main() {
  const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.NEXTFORM_ISOLATED_DATABASE, "1",
    "OpenClaw chat integration tests must use the disposable database");
  assert.ok(["127.0.0.1", "::1", "localhost"].includes(databaseUrl.hostname),
    "OpenClaw chat integration tests must use local PostgreSQL");
  assert.equal(databaseUrl.pathname, "/nextform_quick_actions_e2e_test");

  const previous = {
    nodeEnv: process.env.NODE_ENV,
    sessionSecret: process.env.SESSION_SECRET,
    gatewayUrl: process.env.OPENCLAW_GATEWAY_URL,
    gatewayToken: process.env.OPENCLAW_GATEWAY_TOKEN,
    localMode: process.env.OPENCLAW_GATEWAY_LOCAL_MODE,
    openAiKey: process.env.OPENAI_API_KEY,
    aiProvider: process.env.AI_PROVIDER,
    fetch: globalThis.fetch,
  };
  const userId = `openclaw-chat-${randomUUID()}`;
  const otherUserId = `openclaw-chat-other-${randomUUID()}`;
  const email = `${userId}@example.test`;
  const otherEmail = `${otherUserId}@example.test`;
  const sessionToken = createOpaqueToken();
  const otherSessionToken = createOpaqueToken();
  const gatewayTokenSentinel = "OPENCLAW_TEST_GATEWAY_TOKEN_SENTINEL";
  const privatePromptSentinel = "OPENCLAW_TEST_PRIVATE_PROMPT_SENTINEL";
  const rawResponseSentinel = "OPENCLAW_TEST_RAW_RESPONSE_SENTINEL";
  process.env.NODE_ENV = "test";
  process.env.SESSION_SECRET = randomUUID() + randomUUID();
  process.env.OPENCLAW_GATEWAY_URL = "https://gateway.example.test";
  process.env.OPENCLAW_GATEWAY_TOKEN = gatewayTokenSentinel;
  delete process.env.OPENCLAW_GATEWAY_LOCAL_MODE;
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_PROVIDER;

  const [{ default: app }] = await Promise.all([import("../src/app")]);
  const apiFetch = globalThis.fetch;
  let gatewayChatRequests = 0;
  let rejectGatewayChat = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://gateway.example.test");
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${gatewayTokenSentinel}`);
    assert.equal(init?.redirect, "manual");
    if (url.pathname === "/health") return new Response("ok", { status: 200 });
    if (url.pathname === "/v1/chat/completions") {
      gatewayChatRequests += 1;
      if (rejectGatewayChat) {
        return new Response(JSON.stringify({
          error: { code: "provider_error", message: rawResponseSentinel },
        }), { status: 503, headers: { "Content-Type": "application/json" } });
      }
      const request = JSON.parse(String(init?.body));
      assert.ok(request.messages.some((message: { content: string }) =>
        message.content.includes(privatePromptSentinel)));
      return new Response(JSON.stringify({
        choices: [{ message: { content: "A persisted OpenClaw response." } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error("Unexpected provider endpoint");
  };

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const cookie = (token: string) => `nextform_session=${token}`;
  const call = (path: string, token: string | undefined, method = "GET", body?: unknown) => apiFetch(
    `${origin}/api${path}`,
    {
      method,
      headers: {
        ...(token ? { cookie: cookie(token) } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
        origin,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  );
  let agentId: string | undefined;
  try {
    await db.insert(authUsers).values([
      { id: userId, email, passwordHash: "isolated-chat-test-only" },
      { id: otherUserId, email: otherEmail, passwordHash: "isolated-chat-test-only" },
    ]);
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    await db.insert(authSessions).values([
      {
        id: randomUUID(), userId, tokenHash: hashSessionToken(sessionToken),
        expiresAt, createdAt: new Date(), lastSeenAt: new Date(),
      },
      {
        id: randomUUID(), userId: otherUserId, tokenHash: hashSessionToken(otherSessionToken),
        expiresAt, createdAt: new Date(), lastSeenAt: new Date(),
      },
    ]);
    const agent = await saveRecord(userId, {
      kind: "agent",
      title: "Isolated OpenClaw chat",
      content: "Use the supplied user message.",
      agentType: "conversational",
    });
    agentId = agent.id;
    const chatPath = `/agents/${agent.id}/chat`;

    assert.equal((await call(chatPath, undefined)).status, 401,
      "the real API middleware rejects unauthenticated chat reads");
    const opened = await call(chatPath, sessionToken, "POST", {});
    assert.equal(opened.status, 200, `opening the chat failed: ${await opened.clone().text()}`);
    const selectedProvider = await call(`${chatPath}/provider`, sessionToken, "PUT", { provider: "openclaw" });
    assert.equal(selectedProvider.status, 200,
      `selecting the provider failed: ${await selectedProvider.clone().text()}`);
    assert.equal((await call(chatPath, otherSessionToken)).status, 404,
      "another authenticated user cannot access the agent or conversation");

    const sent = await call(`${chatPath}/messages`, sessionToken, "POST", {
      content: privatePromptSentinel,
    });
    assert.equal(sent.status, 200, `sending a chat message failed: ${await sent.clone().text()}`);
    const sentBody = await sent.json() as { assistantMessage: { content: string; status: string } };
    assert.deepEqual(
      [sentBody.assistantMessage.content, sentBody.assistantMessage.status],
      ["A persisted OpenClaw response.", "complete"],
    );
    assert.equal(gatewayChatRequests, 1);
    const reread = await call(chatPath, sessionToken);
    assert.equal(reread.status, 200);
    const thread = await reread.json() as {
      provider: string;
      messages: Array<{ role: string; content: string; status: string }>;
    };
    assert.equal(thread.provider, "openclaw");
    assert.deepEqual(thread.messages.map(({ role, content, status }) => [role, content, status]), [
      ["user", privatePromptSentinel, "complete"],
      ["assistant", "A persisted OpenClaw response.", "complete"],
    ]);

    rejectGatewayChat = true;
    const failed = await call(`${chatPath}/messages`, sessionToken, "POST", {
      content: "Request that must not fall back.",
    });
    assert.equal(failed.status, 502);
    const failureBody = await failed.json() as { error: string };
    assert.equal(failureBody.error, "OPENCLAW_GATEWAY_ERROR");
    assert.equal(gatewayChatRequests, 2, "a gateway error does not call OpenAI or retry another provider");
    const failedThread = await (await call(chatPath, sessionToken)).json() as {
      messages: Array<{ role: string; content: string; status: string }>;
    };
    assert.deepEqual(failedThread.messages.slice(-2).map(({ role, content, status }) => [role, content, status]), [
      ["user", "Request that must not fall back.", "complete"],
      ["assistant", "OPENCLAW_GATEWAY_ERROR", "failed"],
    ]);
    const persistedRows = await db.select().from(agentChatMessages)
      .where(eq(agentChatMessages.userId, userId));
    assert.equal(persistedRows.length, 4);
    assert.equal(JSON.stringify(failureBody).includes(rawResponseSentinel), false);
    console.log("PASS: authenticated OpenClaw chat persists safe responses, isolates users, and sanitizes failures without fallback.");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(agentChatMessages).where(eq(agentChatMessages.userId, userId));
    await db.delete(agentChats).where(eq(agentChats.userId, userId));
    await db.delete(agentInstructionVersions).where(eq(agentInstructionVersions.userId, userId));
    if (agentId) await db.delete(workRecords).where(andChatRecord(userId, agentId));
    await db.delete(workSettings).where(eq(workSettings.userId, userId));
    await db.delete(domainEvents).where(eq(domainEvents.userId, userId));
    await db.delete(authUsers).where(inArrayChatUsers([userId, otherUserId]));
    globalThis.fetch = previous.fetch;
    restoreEnvironment("NODE_ENV", previous.nodeEnv);
    restoreEnvironment("SESSION_SECRET", previous.sessionSecret);
    restoreEnvironment("OPENCLAW_GATEWAY_URL", previous.gatewayUrl);
    restoreEnvironment("OPENCLAW_GATEWAY_TOKEN", previous.gatewayToken);
    restoreEnvironment("OPENCLAW_GATEWAY_LOCAL_MODE", previous.localMode);
    restoreEnvironment("OPENAI_API_KEY", previous.openAiKey);
    restoreEnvironment("AI_PROVIDER", previous.aiProvider);
    await pool.end();
  }
}

function restoreEnvironment(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function andChatRecord(userId: string, agentId: string) {
  return and(eq(workRecords.userId, userId), eq(workRecords.id, agentId));
}

function inArrayChatUsers(userIds: string[]) {
  return inArray(authUsers.id, userIds);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "OpenClaw chat integration test failed.");
  process.exitCode = 1;
});
