import { randomBytes } from "node:crypto";
import { claimReadyAuthorization, READY_PROMPT } from "./openclawLiveAuthorization.mjs";
import { startOpenClawTransportDiagnostic } from "./openclawTransportDiagnostics.mjs";

export const OPENCLAW_RESERVED_PORT = 18789;
export const OPENCLAW_GPT6_LUNA_MODEL = "openai/gpt-6-luna";
export const OPENCLAW_GATEWAY_MODEL_ALIAS = "openclaw/default";
export const OPENCLAW_READONLY_CHECK_TIMEOUT_MS = 5_000;
export const OPENCLAW_LIVE_MODEL_CHECK_TIMEOUT_MS = 20_000;
export const OPENCLAW_LIVE_MODEL_CHECK_MAX_TOKENS = 16;

export function resolveGatewayToken(configuredToken, generate = () => randomBytes(32).toString("base64url")) {
  const configured = typeof configuredToken === "string" ? configuredToken.trim() : "";
  return configured || generate();
}

export function openClawGatewayArgs(port = OPENCLAW_RESERVED_PORT) {
  return ["gateway", "run", "--bind", "loopback", "--port", String(port)];
}

export function isReadOnlyCatalogCheckAuthorized(environment) {
  return environment?.OPENCLAW_ALLOW_AUTHENTICATED_CATALOG_CHECK === "1";
}

export function isLiveModelCheckAuthorized(environment) {
  return environment?.OPENCLAW_ALLOW_LIVE_MODEL_CHECK === "1";
}

function verificationFailure(error) {
  const name = error && typeof error === "object" && "name" in error
    ? String(error.name)
    : "";
  return name === "TimeoutError" || name === "AbortError"
    ? "OPENCLAW_TIMEOUT"
    : "OPENCLAW_UNREACHABLE";
}

function advertisedModelIds(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.data)) return [];
  return [...new Set(payload.data
    .map((entry) => entry && typeof entry === "object" ? entry.id : null)
    .filter((id) => typeof id === "string" && id.length > 0 && id.length <= 128)
    .map((id) => id.replace(/[\u0000-\u001f\u007f]/g, "")))].slice(0, 100);
}

/**
 * Read-only local Gateway check. Callers must obtain explicit operator
 * authorization before supplying the runtime token.
 */
export async function verifyOpenClawReadOnly({
  authorized = false,
  token,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (authorized !== true) {
    throw new Error("OPENCLAW_DIAGNOSTIC_AUTHORIZATION_REQUIRED");
  }
  if (typeof token !== "string" || !token.trim()) {
    throw new Error("OPENCLAW_TOKEN_REQUIRED");
  }
  if (typeof fetchImpl !== "function") throw new Error("FETCH_UNAVAILABLE");

  const baseUrl = `http://127.0.0.1:${OPENCLAW_RESERVED_PORT}`;
  const headers = {
    Authorization: `Bearer ${token.trim()}`,
    Accept: "application/json",
  };
  const checkGet = async (path) => {
    try {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(OPENCLAW_READONLY_CHECK_TIMEOUT_MS),
      });
      let payload = null;
      if (path === "/v1/models") payload = await response.json().catch(() => null);
      await response.body?.cancel().catch(() => undefined);
      return { response, payload };
    } catch (error) {
      return { errorCode: verificationFailure(error) };
    }
  };

  const healthCheck = await checkGet("/health");
  const catalogCheck = await checkGet("/v1/models");
  const health = healthCheck.response
    ? {
        status: healthCheck.response.ok ? "passed" : "failed",
        httpStatus: healthCheck.response.status,
        authenticatedRequest: true,
        provesAuthentication: false,
        ...(healthCheck.response.ok ? {} : {
          errorCode: healthCheck.response.status === 401 || healthCheck.response.status === 403
            ? "OPENCLAW_AUTH_FAILED"
            : "OPENCLAW_HEALTH_FAILED",
        }),
      }
    : {
        status: "failed",
        authenticatedRequest: true,
        provesAuthentication: false,
        errorCode: healthCheck.errorCode,
      };

  let modelCatalog;
  let modelReport;
  if (catalogCheck.response) {
    const response = catalogCheck.response;
    const ids = response.ok ? advertisedModelIds(catalogCheck.payload) : [];
    const validCatalog = response.ok
      && catalogCheck.payload
      && typeof catalogCheck.payload === "object"
      && Array.isArray(catalogCheck.payload.data);
    modelCatalog = {
      status: validCatalog ? "passed" : "failed",
      httpStatus: response.status,
      authenticationConfirmed: response.ok,
      ...(validCatalog ? { advertisedModelIds: ids } : {}),
      ...(!response.ok
        ? sanitizeOpenClawResponseError(response.status, catalogCheck.payload)
        : !validCatalog ? { errorCode: "OPENCLAW_INVALID_RESPONSE" } : {}),
    };
    modelReport = {
      configuredProviderModel: OPENCLAW_GPT6_LUNA_MODEL,
      advertisedGatewayAlias: OPENCLAW_GATEWAY_MODEL_ALIAS,
      gatewayAliasAdvertised: validCatalog && ids.includes(OPENCLAW_GATEWAY_MODEL_ALIAS),
      providerModelAdvertised: validCatalog && ids.includes(OPENCLAW_GPT6_LUNA_MODEL),
      effectiveProviderAvailability: "not_verified",
      availabilityLimit: "The Gateway catalog reports OpenClaw model IDs; it does not verify provider credentials or successful inference.",
    };
  } else {
    modelCatalog = {
      status: "failed",
      authenticationConfirmed: false,
      errorCode: catalogCheck.errorCode,
    };
    modelReport = {
      configuredProviderModel: OPENCLAW_GPT6_LUNA_MODEL,
      advertisedGatewayAlias: OPENCLAW_GATEWAY_MODEL_ALIAS,
      gatewayAliasAdvertised: null,
      providerModelAdvertised: null,
      effectiveProviderAvailability: "not_verified",
      availabilityLimit: "The Gateway model catalog could not be read.",
    };
  }

  return {
    gatewayHealth: health,
    modelCatalog,
    model: modelReport,
    requestPolicy: {
      methods: ["GET"],
      paths: ["/health", "/v1/models"],
      chatCompletionsRequested: false,
    },
    limitations: [
      "The /health endpoint may be public; its HTTP status alone does not prove token validity.",
      "A successful authenticated /v1/models response verifies Gateway token acceptance, not upstream provider access.",
      "The catalog does not establish that the configured provider model can complete inference.",
    ],
  };
}

/**
 * One deliberately narrow, billable inference request. Callers must obtain
 * separate explicit authorization before invoking it.
 */
export async function verifyOpenClawLiveModel({
  authorized = false,
  token,
  fetchImpl = globalThis.fetch,
  authorizationPath,
} = {}) {
  if (authorized !== true) {
    throw new Error("OPENCLAW_LIVE_MODEL_AUTHORIZATION_REQUIRED");
  }
  if (typeof token !== "string" || !token.trim()) {
    throw new Error("OPENCLAW_TOKEN_REQUIRED");
  }
  if (typeof fetchImpl !== "function") throw new Error("FETCH_UNAVAILABLE");

  const finish = await claimReadyAuthorization(authorizationPath);
  const diagnostic = startOpenClawTransportDiagnostic({ kind: "live_check" });
  let report;
  try {
    report = await sendApprovedLiveModelRequest(token, fetchImpl, diagnostic);
    return report;
  } finally {
    diagnostic.finish(report?.status === "passed" ? "response_complete"
      : report?.errorCode === "OPENCLAW_TIMEOUT" ? "timeout"
      : report?.errorCode === "OPENCLAW_UNREACHABLE" ? "transport_error"
      : report?.httpStatus && report.httpStatus >= 400 ? "http_error" : "invalid_response");
    await finish(report);
  }
}

async function sendApprovedLiveModelRequest(token, fetchImpl, diagnostic) {
  const path = "/v1/chat/completions";
  const requestBody = {
    model: OPENCLAW_GATEWAY_MODEL_ALIAS,
    messages: [{ role: "user", content: READY_PROMPT }],
    max_tokens: OPENCLAW_LIVE_MODEL_CHECK_MAX_TOKENS,
    stream: false,
  };

  let response;
  try {
    response = await fetchImpl(`http://127.0.0.1:${OPENCLAW_RESERVED_PORT}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.trim()}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestBody),
      redirect: "manual",
      signal: AbortSignal.timeout(OPENCLAW_LIVE_MODEL_CHECK_TIMEOUT_MS),
    });
    diagnostic.headers(response.status);
  } catch (error) {
    return {
      status: "failed",
      evidence: "live_model_request",
      errorCode: verificationFailure(error),
      requestPolicy: {
        method: "POST",
        path,
        model: OPENCLAW_GATEWAY_MODEL_ALIAS,
        maxOutputTokens: OPENCLAW_LIVE_MODEL_CHECK_MAX_TOKENS,
        crmDataIncluded: false,
        toolsRequested: false,
        actionsRequested: false,
        retries: 0,
      },
    };
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") diagnostic.finish("timeout");
    // Never log arbitrary provider response text.
  }
  const requestPolicy = {
    method: "POST",
    path,
    model: OPENCLAW_GATEWAY_MODEL_ALIAS,
    maxOutputTokens: OPENCLAW_LIVE_MODEL_CHECK_MAX_TOKENS,
    crmDataIncluded: false,
    toolsRequested: false,
    actionsRequested: false,
    retries: 0,
  };

  if (!response.ok) {
    return {
      status: "failed",
      evidence: "live_model_request",
      httpStatus: response.status,
      ...sanitizeOpenClawResponseError(response.status, payload),
      requestPolicy,
    };
  }

  const choice = payload && typeof payload === "object" && Array.isArray(payload.choices)
    ? payload.choices[0]
    : undefined;
  const message = choice && typeof choice === "object" ? choice.message : undefined;
  const content = message && typeof message === "object" ? message.content : undefined;
  const hasToolCalls = message && typeof message === "object" && Array.isArray(message.tool_calls)
    && message.tool_calls.length > 0;
  if (typeof content !== "string" || hasToolCalls) {
    return {
      status: "failed",
      evidence: "live_model_request",
      httpStatus: response.status,
      errorCode: "OPENCLAW_INVALID_RESPONSE",
      requestPolicy,
    };
  }

  return {
    status: "passed",
    evidence: "live_model_request",
    httpStatus: response.status,
    model: OPENCLAW_GATEWAY_MODEL_ALIAS,
    reply: content.slice(0, 200),
    requestPolicy,
  };
}

export function reservedVmApiEnvironment(baseEnvironment, configPath, gatewayToken) {
  return {
    ...baseEnvironment,
    OPENCLAW_GATEWAY_TOKEN: gatewayToken,
    OPENCLAW_GATEWAY_LOCAL_MODE: "1",
    OPENCLAW_GATEWAY_URL: `http://127.0.0.1:${OPENCLAW_RESERVED_PORT}`,
    OPENCLAW_GATEWAY_PORT: String(OPENCLAW_RESERVED_PORT),
    OPENCLAW_CONFIG_PATH: configPath,
  };
}

const gatewayRuntimeEnvironmentKeys = [
  "PATH",
  "HOME",
  "TMP",
  "TEMP",
  "TMPDIR",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "LANG",
  "LC_ALL",
  "TZ",
  "NODE_ENV",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "NIX_SSL_CERT_FILE",
  "OPENAI_API_KEY",
];

export function reservedVmGatewayEnvironment(baseEnvironment, configPath, gatewayToken) {
  const environment = {};
  for (const key of gatewayRuntimeEnvironmentKeys) {
    const value = baseEnvironment[key];
    if (typeof value === "string") environment[key] = value;
  }

  environment.OPENCLAW_GATEWAY_TOKEN = gatewayToken;
  environment.OPENCLAW_CONFIG_PATH = configPath;
  environment.OPENCLAW_GATEWAY_PORT = String(OPENCLAW_RESERVED_PORT);
  return environment;
}

export function isValidReservedVmGatewayConfig(config) {
  const gateway = config?.gateway;
  return gateway?.mode === "local"
    && gateway?.port === OPENCLAW_RESERVED_PORT
    && gateway?.bind === "loopback"
    && gateway?.auth?.mode === "token"
    && gateway?.http?.endpoints?.chatCompletions?.enabled === true;
}

export function restartDelayMs(failedStarts) {
  const attempt = Math.max(0, Math.floor(failedStarts));
  return Math.min(1_000 * (2 ** attempt), 30_000);
}

export function gatewayFailureAction({ exitCode, spawnErrorCode }) {
  if (spawnErrorCode === "ENOENT") return "missing_binary";
  if (exitCode === 78) return "configuration_error";
  return "restart";
}

const SAFE_PROVIDER_ERROR_CODES = new Set([
  "invalid_api_key",
  "authentication_error",
  "model_not_found",
  "model_unavailable",
  "model_not_available",
  "unsupported_model",
  "model_not_allowed",
  "model_not_configured",
  "model_not_in_allowlist",
  "model_not_permitted",
  "rate_limit_exceeded",
  "insufficient_quota",
  "unsupported_parameter",
  "unsupported_value",
  "invalid_request_error",
  "context_length_exceeded",
  "incomplete_result",
]);

const GATEWAY_MODEL_POLICY_CODES = new Set([
  "model_not_allowed",
  "model_not_configured",
  "model_not_in_allowlist",
]);

const OPENAI_PROVIDER_CODES = new Set([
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
]);

export function sanitizeOpenClawResponseError(status, payload) {
  const error = payload && typeof payload === "object" ? payload.error : undefined;
  const code = error && typeof error === "object" && typeof error.code === "string"
    ? error.code.toLowerCase()
    : "";
  const type = error && typeof error === "object" && typeof error.type === "string"
    ? error.type.toLowerCase()
    : "";
  const message = error && typeof error === "object" && typeof error.message === "string"
    ? error.message.toLowerCase()
    : "";
  const source = error && typeof error === "object"
    ? String(error.source ?? error.provider ?? "").toLowerCase()
    : "";
  const apiKeyRejected = ["invalid_api_key", "authentication_error"].includes(code)
    || /(?:invalid|incorrect|missing).{0,24}api[ _-]?key|api[ _-]?key.{0,24}(?:invalid|incorrect|missing)/.test(`${type} ${message}`);
  const modelUnavailable = [
    "model_not_found",
    "model_unavailable",
    "model_not_available",
    "unsupported_model",
  ].includes(code)
    || /model.{0,48}(?:not found|unavailable|unknown|does not exist)/.test(`${type} ${message}`);
  const rateLimited = ["rate_limit_exceeded", "insufficient_quota"].includes(code);
  const payloadIncompatible = [
    "unsupported_parameter",
    "unsupported_value",
    "invalid_request_error",
    "context_length_exceeded",
  ].includes(code)
    || /unsupported (?:parameter|field|value)|invalid (?:request|payload)|context length/.test(`${type} ${message}`);
  const gatewayModelPolicy = GATEWAY_MODEL_POLICY_CODES.has(code)
    || /model.{0,48}(?:not allowed|not configured|not permitted|not in (?:the )?allowlist)/.test(`${type} ${message}`);
  const outputLimit = code === "incomplete_result"
    || /(?:reached|hit) (?:its )?output token limit|output token limit before generating/.test(message);
  const providerCode = SAFE_PROVIDER_ERROR_CODES.has(code) ? code : undefined;

  let errorCode = "OPENCLAW_REQUEST_REJECTED";
  let category = "request_rejected";
  if (apiKeyRejected) {
    errorCode = "OPENAI_CREDENTIALS";
    category = "credentials";
  } else if (outputLimit) {
    errorCode = "OPENCLAW_OUTPUT_LIMIT";
    category = "output_limit";
  } else if (modelUnavailable || gatewayModelPolicy) {
    errorCode = "OPENAI_MODEL_UNAVAILABLE";
    category = "model_unavailable";
  } else if (rateLimited || status === 429) {
    errorCode = "OPENAI_RATE_LIMIT";
    category = "rate_limit";
  } else if (payloadIncompatible) {
    errorCode = "OPENCLAW_PAYLOAD_INCOMPATIBLE";
    category = "payload_incompatible";
  } else if (status === 401 || status === 403) {
    errorCode = "OPENCLAW_AUTH_FAILED";
    category = "authentication";
  } else if (status >= 500) {
    errorCode = "OPENCLAW_PROVIDER_ERROR";
    category = "provider_error";
  }

  const origin = outputLimit || gatewayModelPolicy || source === "gateway" || source === "openclaw"
    ? "gateway"
    : source === "openai" || (providerCode && OPENAI_PROVIDER_CODES.has(providerCode))
      ? "provider"
      : "unknown";

  return {
    errorCode,
    diagnosticCategory: category,
    errorOrigin: origin,
    ...(providerCode ? { providerErrorCode: providerCode } : {}),
  };
}

export function openClawResponseErrorCode(status, payload) {
  return sanitizeOpenClawResponseError(status, payload).errorCode;
}
