import { randomUUID } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { db, workUsage } from "@workspace/db";
import { fail, userLock } from "./workspace";

type Message = { role: "system" | "user" | "assistant"; content: string };
export interface TextProvider {
  configured(): boolean;
  complete(model: string, maxTokens: number, messages: Message[]): Promise<{
    content: string; inputTokens: number; outputTokens: number;
  }>;
}

export type ProviderMode = "openai" | "development_mock" | "unavailable";

export function openAIKey() {
  const key = process.env.OPENAI_API_KEY?.trim();
  return key || null;
}

// Provider adapters are server-only. No browser keys, fabricated connectors or tool execution.
export const openAIProvider: TextProvider = {
  configured: () => Boolean(openAIKey()),
  async complete(model, maxTokens, messages) {
    const key = openAIKey();
    if (!key) fail(503, "OPENAI_NOT_CONFIGURED");
    let response: globalThis.Response;
    try {
      response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ model, max_completion_tokens: maxTokens, messages }),
        signal: AbortSignal.timeout(60000),
      });
    } catch { fail(504, "AI_TIMEOUT"); }
    if (!response.ok) {
      const status = response.status;
      let providerCode = "";
      let providerType = "";
      try {
        const payload = await response.json() as { error?: { code?: unknown; type?: unknown } };
        providerCode = typeof payload.error?.code === "string" ? payload.error.code.toLowerCase() : "";
        providerType = typeof payload.error?.type === "string" ? payload.error.type.toLowerCase() : "";
      } catch {
        // The provider body is intentionally not logged or persisted.
      }
      const modelUnavailable = providerCode.includes("model_not_found") ||
        providerType.includes("model_not_found");
      if (modelUnavailable || status === 404) fail(400, "OPENAI_MODEL_UNAVAILABLE");
      if (status === 401) fail(502, "OPENAI_CREDENTIALS");
      if (status === 403) fail(502, "OPENAI_ACCESS_DENIED");
      if (status === 429) {
        const quotaInsufficient = [providerCode, providerType].some((value) =>
          ["insufficient_quota", "billing_hard_limit_reached", "quota_exceeded", "billing_limit_exceeded"].includes(value),
        );
        if (quotaInsufficient) fail(429, "OPENAI_QUOTA_INSUFFICIENT");
        fail(429, "OPENAI_RATE_LIMIT");
      }
      if (status === 400) fail(400, "OPENAI_REQUEST_REJECTED");
      fail(502, "OPENAI_UNAVAILABLE");
    }
    let result: {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    try {
      result = await response.json() as typeof result;
    } catch {
      fail(502, "OPENAI_INVALID_RESPONSE");
    }
    const content = result.choices?.[0]?.message?.content;
    if (!content) fail(502, "OPENAI_EMPTY_RESPONSE");
    const inputTokens = result.usage?.prompt_tokens;
    const outputTokens = result.usage?.completion_tokens;
    if (!Number.isSafeInteger(inputTokens) || !Number.isSafeInteger(outputTokens)) fail(502, "OPENAI_USAGE_MISSING");
    return { content, inputTokens: inputTokens!, outputTokens: outputTokens! };
  },
};

const developmentMockProvider: TextProvider = {
  configured: () => process.env.NODE_ENV === "development" && process.env.AI_PROVIDER === "mock",
  async complete() {
    return {
      content: "[SVILUPPO MOCK] Risposta simulata; nessuna chiamata OpenAI è stata eseguita.",
      inputTokens: 0,
      outputTokens: 0,
    };
  },
};

export function providerMode(): ProviderMode {
  if (openAIProvider.configured()) return "openai";
  if (developmentMockProvider.configured()) return "development_mock";
  return "unavailable";
}

export function providerAvailable(): boolean {
  return providerMode() !== "unavailable";
}

export async function runMetered(userId: string, model: string, maxTokens: number, messages: Message[]) {
  const mode = providerMode();
  if (mode === "unavailable") fail(503, "OPENAI_NOT_CONFIGURED");
  if (messages.reduce((n, m) => n + m.content.length, 0) > 48000) fail(400, "AI_INPUT_LIMIT");
  if (mode === "development_mock") {
    return developmentMockProvider.complete(model, maxTokens, messages);
  }

  const id = randomUUID();
  await db.transaction(async tx => {
    await userLock(tx, userId);
    const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(workUsage)
      .where(and(eq(workUsage.userId, userId), gte(workUsage.createdAt, new Date(Date.now() - 60000))));
    if ((row?.count ?? 0) >= 5) fail(429, "LOCAL_RATE_LIMIT");
    await tx.insert(workUsage).values({ id, userId });
  });
  try {
    const result = await openAIProvider.complete(model, maxTokens, messages);
    await db.update(workUsage).set({ inputTokens: result.inputTokens, outputTokens: result.outputTokens, status: "success" })
      .where(and(eq(workUsage.id, id), eq(workUsage.userId, userId)));
    return result;
  } catch (err) {
    await db.update(workUsage).set({ status: "error" })
      .where(and(eq(workUsage.id, id), eq(workUsage.userId, userId)));
    throw err;
  }
}
