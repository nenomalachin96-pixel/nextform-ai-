import { randomBytes } from "node:crypto";

export const OPENCLAW_RESERVED_PORT = 18789;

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

export function openClawResponseErrorCode(status, payload) {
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
  if (
    ["invalid_api_key", "authentication_error"].includes(code)
    || /(?:invalid|incorrect|missing).{0,24}api[ _-]?key|api[ _-]?key.{0,24}(?:invalid|incorrect|missing)/.test(`${type} ${message}`)
  ) return "OPENAI_CREDENTIALS";
  if (["model_not_found", "model_unavailable"].includes(code)) return "OPENAI_MODEL_UNAVAILABLE";
  if (["rate_limit_exceeded", "insufficient_quota"].includes(code)) return "OPENAI_RATE_LIMIT";
  if (status === 401 || status === 403) return "OPENCLAW_AUTH_FAILED";
  if (status === 429) return "OPENCLAW_RATE_LIMIT";
  if (status >= 500) return "OPENCLAW_PROVIDER_ERROR";
  return "OPENCLAW_REQUEST_REJECTED";
}
