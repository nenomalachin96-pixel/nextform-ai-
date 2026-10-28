import { randomUUID } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { db, workUsage } from "@workspace/db";
import { fail, userLock } from "./workspace";

type Message = { role: "system" | "user" | "assistant"; content: string };
export type CompletionOptions = {
  tokenParameter?: "max_completion_tokens" | "max_tokens";
};
export interface TextProvider {
  configured(): boolean;
  complete(model: string, maxTokens: number, messages: Message[], options?: CompletionOptions): Promise<{
    content: string; inputTokens: number; outputTokens: number;
  }>;
}

export type ProviderMode = "openai" | "development_mock" | "unavailable";

export function openAIKey() {
  const key = process.env.OPENAI_API_KEY?.trim();
  return key || null;
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function textFrom(value: unknown): string | null {
  if (typeof value === "string") return value.trim() ? value : null;
  if (Array.isArray(value)) {
    const parts = value.map((part) => {
      if (typeof part === "string") return part;
      const item = asObject(part);
      const type = item?.type;
      return item && (type === "text" || type === "output_text" || type === undefined) &&
        typeof item.text === "string" ? item.text : "";
    });
    const text = parts.join("");
    return text.trim() ? text : null;
  }
  const item = asObject(value);
  return item && (item.type === "text" || item.type === "output_text" || item.type === undefined) &&
    typeof item.text === "string" && item.text.trim() ? item.text : null;
}

function hasRefusal(value: unknown): boolean {
  const isRefusal = (part: unknown) => {
    const item = asObject(part);
    return item?.type === "refusal" ||
      (typeof item?.refusal === "string" && item.refusal.trim().length > 0);
  };
  return Array.isArray(value) ? value.some(isRefusal) : isRefusal(value);
}

function extractOpenAIText(result: JsonObject): string {
  const incomplete = asObject(result.incomplete_details);
  let truncated = result.status === "incomplete" && incomplete?.reason === "max_output_tokens";

  let recognizedShape = false;
  if (Array.isArray(result.choices)) {
    recognizedShape = true;
    const choice = asObject(result.choices[0]);
    if (choice) {
      if (choice.finish_reason === "length") truncated = true;
      if (choice.finish_reason === "content_filter" || choice.finish_reason === "refusal") {
        fail(502, "OPENAI_REFUSAL");
      }

      const message = asObject(choice.message);
      if (message) {
        if (typeof message.refusal === "string" && message.refusal.trim()) {
          fail(502, "OPENAI_REFUSAL");
        }
        if (hasRefusal(message.content)) fail(502, "OPENAI_REFUSAL");
        const content = textFrom(message.content);
        if (content) return content;
      }
      const legacyText = textFrom(choice.text);
      if (legacyText) return legacyText;
    }
  }

  if (Object.hasOwn(result, "output_text")) {
    recognizedShape = true;
    const outputText = textFrom(result.output_text);
    if (outputText) return outputText;
  }

  if (Array.isArray(result.output)) {
    recognizedShape = true;
    for (const itemValue of result.output) {
      const item = asObject(itemValue);
      if (!item) continue;
      if (item.type === "refusal" ||
        (typeof item.refusal === "string" && item.refusal.trim())) {
        fail(502, "OPENAI_REFUSAL");
      }
      if (hasRefusal(item.content)) fail(502, "OPENAI_REFUSAL");
      const content = textFrom(item.content) ?? textFrom(item.text);
      if (content) return content;
    }
  }

  if (truncated) fail(502, "OPENAI_TRUNCATED");
  if (!recognizedShape) fail(502, "OPENAI_RESPONSE_FORMAT");
  fail(502, "OPENAI_EMPTY_RESPONSE");
}

// Provider adapters are server-only. No browser keys, fabricated connectors or tool execution.
export const openAIProvider: TextProvider = {
  configured: () => Boolean(openAIKey()),
  async complete(model, maxTokens, messages, options = {}) {
    const key = openAIKey();
    if (!key) fail(503, "OPENAI_NOT_CONFIGURED");
    const tokenParameter = options.tokenParameter ?? "max_completion_tokens";
    let response: globalThis.Response;
    try {
      response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ model, [tokenParameter]: maxTokens, messages }),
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
      fail(502, "OPENAI_PROVIDER_ERROR");
    }
    let result: JsonObject;
    try {
      result = asObject(await response.json()) ?? {};
    } catch {
      fail(502, "OPENAI_INVALID_RESPONSE");
    }
    const content = extractOpenAIText(result);
    const usage = asObject(result.usage);
    const inputTokens = usage?.prompt_tokens ?? usage?.input_tokens;
    const outputTokens = usage?.completion_tokens ?? usage?.output_tokens;
    if (typeof inputTokens !== "number" || !Number.isSafeInteger(inputTokens) ||
      typeof outputTokens !== "number" || !Number.isSafeInteger(outputTokens)) {
      fail(502, "OPENAI_USAGE_MISSING");
    }
    return { content, inputTokens, outputTokens };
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

export async function runMetered(
  userId: string,
  model: string,
  maxTokens: number,
  messages: Message[],
  options: CompletionOptions = {},
) {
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
    const result = await openAIProvider.complete(model, maxTokens, messages, options);
    await db.update(workUsage).set({ inputTokens: result.inputTokens, outputTokens: result.outputTokens, status: "success" })
      .where(and(eq(workUsage.id, id), eq(workUsage.userId, userId)));
    return result;
  } catch (err) {
    await db.update(workUsage).set({ status: "error" })
      .where(and(eq(workUsage.id, id), eq(workUsage.userId, userId)));
    throw err;
  }
}
