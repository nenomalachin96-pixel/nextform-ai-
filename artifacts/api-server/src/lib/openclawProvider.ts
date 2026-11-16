import { isIP } from "node:net";
import { OPENCLAW_CHAT_TIMEOUT_MS } from "./agentChatLimits";
import { fail } from "./workspace";
import { logger } from "./logger";
import {
  startOpenClawTransportDiagnostic,
  type OpenClawTransportDiagnostic,
} from "../../scripts/openclawTransportDiagnostics.mjs";
export { OPENCLAW_CHAT_TIMEOUT_MS } from "./agentChatLimits";

export type OpenClawMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type OpenClawHealthStatus = {
  status: "not_configured" | "reachable" | "unreachable";
  connectionMode: "local_loopback" | "external_https" | null;
  missingSecrets: string[];
  checkedAt: string | null;
  errorCode: string | null;
  authentication: "verified" | "rejected" | "not_verified";
  advertisedAlias: string | null;
  modelAvailability: "not_verified";
};

export const OPENCLAW_SECRET_NAMES = [
  "OPENCLAW_GATEWAY_URL",
  "OPENCLAW_GATEWAY_TOKEN",
] as const;

type GatewayConfig = { baseUrl: URL; token: string };

type ConnectionMode = OpenClawHealthStatus["connectionMode"];
const LOCAL_GATEWAY_URL = "http://127.0.0.1:18789";
const OPENCLAW_GATEWAY_MODEL_ALIAS = "openclaw/default";

function localGatewayMode(): boolean {
  return process.env.OPENCLAW_GATEWAY_LOCAL_MODE?.trim() === "1";
}

function missingSecrets(localMode: boolean): string[] {
  return [
    ...(!localMode && !process.env.OPENCLAW_GATEWAY_URL?.trim() ? ["OPENCLAW_GATEWAY_URL"] : []),
    ...(!process.env.OPENCLAW_GATEWAY_TOKEN?.trim() ? ["OPENCLAW_GATEWAY_TOKEN"] : []),
  ];
}

function parseConfig(): {
  config?: GatewayConfig;
  missing: string[];
  error?: string;
  connectionMode: ConnectionMode;
} {
  const localMode = localGatewayMode();
  const connectionMode: ConnectionMode = localMode
    ? "local_loopback"
    : process.env.OPENCLAW_GATEWAY_URL?.trim()
      ? "external_https"
      : null;
  const missing = missingSecrets(localMode);
  if (missing.length) return { missing, connectionMode };
  try {
    const configuredUrl = localMode
      ? process.env.OPENCLAW_GATEWAY_URL?.trim() || LOCAL_GATEWAY_URL
      : process.env.OPENCLAW_GATEWAY_URL!.trim();
    const baseUrl = new URL(configuredUrl);
    const host = baseUrl.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (localMode) {
      if (
        baseUrl.protocol !== "http:" ||
        host !== "127.0.0.1" ||
        baseUrl.port !== "18789" ||
        baseUrl.username ||
        baseUrl.password ||
        baseUrl.search ||
        baseUrl.hash ||
        (baseUrl.pathname !== "/" && baseUrl.pathname !== "")
      ) {
        return { missing, error: "OPENCLAW_URL_INVALID", connectionMode };
      }
      baseUrl.pathname = "/";
      return {
        config: { baseUrl, token: process.env.OPENCLAW_GATEWAY_TOKEN!.trim() },
        missing,
        connectionMode,
      };
    }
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
      return { missing, error: "OPENCLAW_URL_INVALID", connectionMode };
    }
    baseUrl.pathname = "/";
    return {
      config: { baseUrl, token: process.env.OPENCLAW_GATEWAY_TOKEN!.trim() },
      missing,
      connectionMode,
    };
  } catch {
    return { missing, error: "OPENCLAW_URL_INVALID", connectionMode };
  }
}

function errorForStatus(status: number): string {
  if (status === 401 || status === 403) return "OPENCLAW_AUTH_FAILED";
  if (status === 429) return "OPENCLAW_RATE_LIMIT";
  if (status >= 500) return "OPENCLAW_GATEWAY_ERROR";
  return "OPENCLAW_ENDPOINT_ERROR";
}

const safeUpstreamCodes = new Set([
  "invalid_api_key",
  "authentication_error",
  "model_not_found",
  "model_unavailable",
  "model_not_available",
  "unsupported_model",
  "rate_limit_exceeded",
  "insufficient_quota",
  "unsupported_parameter",
  "unsupported_value",
  "invalid_request_error",
  "context_length_exceeded",
  "incomplete_result",
]);

function errorForResponse(status: number, payload: unknown): string {
  const error = payload && typeof payload === "object" && "error" in payload
    ? (payload as { error?: unknown }).error
    : undefined;
  const detail = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = typeof detail.code === "string" ? detail.code.toLowerCase() : "";
  const message = typeof detail.message === "string" ? detail.message.toLowerCase() : "";

  if (code === "invalid_api_key" || code === "authentication_error") return "OPENAI_CREDENTIALS";
  if (
    code === "incomplete_result"
    || /(?:reached|hit) (?:its )?output token limit|output token limit before generating/.test(message)
  ) return "OPENCLAW_OUTPUT_LIMIT";
  if (["model_not_found", "model_unavailable", "model_not_available", "unsupported_model"].includes(code)) {
    return "OPENAI_MODEL_UNAVAILABLE";
  }
  if (code === "rate_limit_exceeded" || code === "insufficient_quota" || status === 429) {
    return "OPENCLAW_RATE_LIMIT";
  }
  return errorForStatus(status);
}

async function request(
  config: GatewayConfig,
  path: "/health" | "/v1/models" | "/v1/chat/completions",
  body?: { model: string; messages: OpenClawMessage[]; max_tokens: number; stream: false },
  diagnostic?: OpenClawTransportDiagnostic,
) {
  try {
    const response = await fetch(new URL(path, config.baseUrl), {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(body ? OPENCLAW_CHAT_TIMEOUT_MS : 5_000),
    });
    diagnostic?.headers(response.status);
    return response;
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
  const unverified = {
    authentication: "not_verified" as const,
    advertisedAlias: null,
    modelAvailability: "not_verified" as const,
  };
  if (parsed.missing.length) {
    return {
      ...unverified,
      status: "not_configured",
      connectionMode: parsed.connectionMode,
      missingSecrets: parsed.missing,
      checkedAt: null,
      errorCode: null,
    };
  }
  const checkedAt = new Date().toISOString();
  if (!parsed.config) {
    return {
      ...unverified,
      status: "unreachable",
      connectionMode: parsed.connectionMode,
      missingSecrets: [],
      checkedAt,
      errorCode: parsed.error ?? "OPENCLAW_URL_INVALID",
    };
  }
  try {
    const response = await request(parsed.config, "/health");
    await response.body?.cancel().catch(() => undefined);
    if (response.status >= 200 && response.status < 300) {
      // Health may be anonymous. Only the protected catalog can establish
      // token acceptance; neither endpoint establishes provider inference.
      let authentication: OpenClawHealthStatus["authentication"] = "not_verified";
      let advertisedAlias: string | null = null;
      let catalogError: string | null = null;
      try {
        const catalog = await request(parsed.config, "/v1/models");
        if (catalog.ok) {
          const payload: unknown = await catalog.json().catch(() => null);
          const data = payload && typeof payload === "object" && "data" in payload ? payload.data : null;
          if (Array.isArray(data)) {
            authentication = "verified";
            if (data.some((item: unknown) => item && typeof item === "object"
              && "id" in item && item.id === OPENCLAW_GATEWAY_MODEL_ALIAS)) {
              advertisedAlias = OPENCLAW_GATEWAY_MODEL_ALIAS;
            }
          } else catalogError = "OPENCLAW_INVALID_RESPONSE";
        } else {
          authentication = catalog.status === 401 || catalog.status === 403 ? "rejected" : "not_verified";
          catalogError = errorForStatus(catalog.status);
          await catalog.body?.cancel().catch(() => undefined);
        }
      } catch (error) {
        catalogError = error instanceof OpenClawError ? error.code : "OPENCLAW_UNREACHABLE";
      }
      return {
        ...unverified,
        authentication,
        advertisedAlias,
        status: "reachable",
        connectionMode: parsed.connectionMode,
        missingSecrets: [],
        checkedAt,
        errorCode: catalogError,
      };
    }
    return {
      ...unverified,
      authentication: response.status === 401 || response.status === 403 ? "rejected" : "not_verified",
      status: "unreachable",
      connectionMode: parsed.connectionMode,
      missingSecrets: [],
      checkedAt,
      errorCode: response.status >= 300 && response.status < 400
        ? "OPENCLAW_REDIRECT_REJECTED"
        : errorForStatus(response.status),
    };
  } catch (error) {
    return {
      ...unverified,
      status: "unreachable",
      connectionMode: parsed.connectionMode,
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

  const diagnostic = startOpenClawTransportDiagnostic({
    kind: "app_chat",
    write: (event) => logger.info(event),
  });
  try {
    const content = await readCompletion(parsed.config, messages, maxTokens, diagnostic);
    diagnostic.finish("response_complete");
    return content;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    diagnostic.finish(code === "OPENCLAW_TIMEOUT" ? "timeout"
      : code === "OPENCLAW_INVALID_RESPONSE" || code === "OPENCLAW_EMPTY_RESPONSE" ? "invalid_response"
      : code === "OPENCLAW_UNREACHABLE" ? "transport_error" : "http_error");
    throw error;
  }
}

async function readCompletion(
  config: GatewayConfig,
  messages: OpenClawMessage[],
  maxTokens: number,
  diagnostic: OpenClawTransportDiagnostic,
): Promise<string> {
  let response: Response;
  try {
    response = await request(config, "/v1/chat/completions", {
      model: OPENCLAW_GATEWAY_MODEL_ALIAS,
      messages,
      max_tokens: maxTokens,
      stream: false,
    }, diagnostic);
  } catch (error) {
    fail(502, error instanceof OpenClawError ? error.code : "OPENCLAW_UNREACHABLE");
  }
  if (!response.ok) {
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      fail(502, "OPENCLAW_REDIRECT_REJECTED");
    }
    let errorPayload: unknown = null;
    try {
      errorPayload = await response.json();
    } catch (error) {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        diagnostic.finish("timeout");
      }
      await response.body?.cancel().catch(() => undefined);
    }
    fail(502, errorForResponse(response.status, errorPayload));
  }

  let result: unknown;
  try {
    result = await response.json();
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      diagnostic.finish("timeout");
    }
    fail(502, "OPENCLAW_INVALID_RESPONSE");
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    fail(502, "OPENCLAW_INVALID_RESPONSE");
  }
  const choices = (result as { choices?: unknown }).choices;
  if (choices !== undefined && !Array.isArray(choices)) fail(502, "OPENCLAW_INVALID_RESPONSE");
  const choice: unknown = (choices as unknown[] | undefined)?.[0];
  if (choice !== undefined && (!choice || typeof choice !== "object" || Array.isArray(choice))) {
    fail(502, "OPENCLAW_INVALID_RESPONSE");
  }
  const message = (choice as { message?: unknown } | undefined)?.message;
  if (message !== undefined && (!message || typeof message !== "object" || Array.isArray(message))) {
    fail(502, "OPENCLAW_INVALID_RESPONSE");
  }
  const content = (message as { content?: unknown } | undefined)?.content;
  if (typeof content !== "string" || !content.trim()) fail(502, "OPENCLAW_EMPTY_RESPONSE");
  return content;
}
