import { isIP } from "node:net";
import { fail } from "./workspace";

export type OpenClawMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type OpenClawHealthStatus = {
  status: "not_configured" | "reachable" | "unreachable";
  missingSecrets: string[];
  checkedAt: string | null;
  errorCode: string | null;
};

export const OPENCLAW_SECRET_NAMES = [
  "OPENCLAW_GATEWAY_URL",
  "OPENCLAW_GATEWAY_TOKEN",
] as const;

type GatewayConfig = { baseUrl: URL; token: string };

function missingSecrets(): string[] {
  return OPENCLAW_SECRET_NAMES.filter((name) => !process.env[name]?.trim());
}

function parseConfig(): { config?: GatewayConfig; missing: string[]; error?: string } {
  const missing = missingSecrets();
  if (missing.length) return { missing };
  try {
    const baseUrl = new URL(process.env.OPENCLAW_GATEWAY_URL!.trim());
    const host = baseUrl.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      baseUrl.protocol !== "https:" ||
      baseUrl.username ||
      baseUrl.password ||
      baseUrl.search ||
      baseUrl.hash ||
      (baseUrl.pathname !== "/" && baseUrl.pathname !== "") ||
      isIP(host) !== 0 ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return { missing, error: "OPENCLAW_URL_INVALID" };
    }
    baseUrl.pathname = "/";
    return { config: { baseUrl, token: process.env.OPENCLAW_GATEWAY_TOKEN!.trim() }, missing };
  } catch {
    return { missing, error: "OPENCLAW_URL_INVALID" };
  }
}

function errorForStatus(status: number): string {
  if (status === 401 || status === 403) return "OPENCLAW_AUTH_FAILED";
  if (status === 429) return "OPENCLAW_RATE_LIMIT";
  if (status >= 500) return "OPENCLAW_GATEWAY_ERROR";
  return "OPENCLAW_ENDPOINT_ERROR";
}

async function request(
  config: GatewayConfig,
  path: "/health" | "/v1/chat/completions",
  body?: { model: string; messages: OpenClawMessage[]; max_tokens: number; stream: false },
) {
  try {
    return await fetch(new URL(path, config.baseUrl), {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(body ? 30_000 : 5_000),
    });
  } catch (error) {
    const name = error && typeof error === "object" && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
    throw new OpenClawError(name === "TimeoutError" || name === "AbortError"
      ? "OPENCLAW_TIMEOUT"
      : "OPENCLAW_UNREACHABLE");
  }
}

export class OpenClawError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "OpenClawError";
  }
}

export function openClawConfigured(): boolean {
  return !!parseConfig().config;
}

export function openClawConfigurationError(): string | null {
  const parsed = parseConfig();
  if (parsed.missing.length) return "OPENCLAW_NOT_CONFIGURED";
  return parsed.config ? null : parsed.error ?? "OPENCLAW_URL_INVALID";
}

export async function checkOpenClawHealth(): Promise<OpenClawHealthStatus> {
  const parsed = parseConfig();
  if (parsed.missing.length) {
    return {
      status: "not_configured",
      missingSecrets: parsed.missing,
      checkedAt: null,
      errorCode: null,
    };
  }
  const checkedAt = new Date().toISOString();
  if (!parsed.config) {
    return {
      status: "unreachable",
      missingSecrets: [],
      checkedAt,
      errorCode: parsed.error ?? "OPENCLAW_URL_INVALID",
    };
  }
  try {
    const response = await request(parsed.config, "/health");
    await response.body?.cancel().catch(() => undefined);
    if (response.status >= 200 && response.status < 300) {
      return { status: "reachable", missingSecrets: [], checkedAt, errorCode: null };
    }
    return {
      status: "unreachable",
      missingSecrets: [],
      checkedAt,
      errorCode: response.status >= 300 && response.status < 400
        ? "OPENCLAW_REDIRECT_REJECTED"
        : errorForStatus(response.status),
    };
  } catch (error) {
    return {
      status: "unreachable",
      missingSecrets: [],
      checkedAt,
      errorCode: error instanceof OpenClawError ? error.code : "OPENCLAW_UNREACHABLE",
    };
  }
}

export async function completeWithOpenClaw(messages: OpenClawMessage[], maxTokens: number): Promise<string> {
  const parsed = parseConfig();
  if (parsed.missing.length) fail(503, "OPENCLAW_NOT_CONFIGURED");
  if (!parsed.config) fail(400, parsed.error ?? "OPENCLAW_URL_INVALID");
  if (messages.reduce((total, message) => total + message.content.length, 0) > 48_000) {
    fail(400, "AI_INPUT_LIMIT");
  }

  let response: Response;
  try {
    response = await request(parsed.config, "/v1/chat/completions", {
      model: "openclaw",
      messages,
      max_tokens: maxTokens,
      stream: false,
    });
  } catch (error) {
    fail(502, error instanceof OpenClawError ? error.code : "OPENCLAW_UNREACHABLE");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    fail(502, response.status >= 300 && response.status < 400
      ? "OPENCLAW_REDIRECT_REJECTED"
      : errorForStatus(response.status));
  }

  let result: { choices?: { message?: { content?: unknown } }[] };
  try {
    result = await response.json() as typeof result;
  } catch {
    fail(502, "OPENCLAW_INVALID_RESPONSE");
  }
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) fail(502, "OPENCLAW_EMPTY_RESPONSE");
  return content;
}
