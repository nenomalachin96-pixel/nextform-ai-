import { randomBytes } from "node:crypto";

export const OPENCLAW_RESERVED_PORT = 18789;
export const OPENCLAW_GPT6_LUNA_MODEL = "openai/gpt-6-luna";
export const OPENCLAW_GATEWAY_MODEL_ALIAS = "openclaw/default";
export const OPENCLAW_SMOKE_TIMEOUT_MS = 60_000;
export const OPENCLAW_SMOKE_MAX_TOKENS = 1024;

export function resolveGatewayToken(configuredToken, generate = () => randomBytes(32).toString("base64url")) {
  const configured = typeof configuredToken === "string" ? configuredToken.trim() : "";
  return configured || generate();
}

export function openClawGatewayArgs(port = OPENCLAW_RESERVED_PORT) {
  return ["gateway", "run", "--bind", "loopback", "--port", String(port)];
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
    && gateway?.auth?.mode === "token";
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
