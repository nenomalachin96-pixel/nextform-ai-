import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  gatewayFailureAction,
  isValidReservedVmGatewayConfig,
  openClawGatewayArgs,
  openClawResponseErrorCode,
  OPENCLAW_GATEWAY_MODEL_ALIAS,
  OPENCLAW_GPT6_LUNA_MODEL,
  OPENCLAW_SMOKE_MAX_TOKENS,
  OPENCLAW_SMOKE_TIMEOUT_MS,
  OPENCLAW_RESERVED_PORT,
  resolveGatewayToken,
  reservedVmApiEnvironment,
  reservedVmGatewayEnvironment,
  restartDelayMs,
  sanitizeOpenClawResponseError,
} from "../scripts/openclawReservedVmPolicy.mjs";

assert.equal(OPENCLAW_RESERVED_PORT, 18789);
assert.equal(OPENCLAW_GPT6_LUNA_MODEL, "openai/gpt-6-luna");
assert.equal(OPENCLAW_GATEWAY_MODEL_ALIAS, "openclaw/default");
assert.equal(OPENCLAW_SMOKE_TIMEOUT_MS, 60_000);
assert.equal(OPENCLAW_SMOKE_MAX_TOKENS, 1024);
assert.deepEqual(openClawGatewayArgs(), [
  "gateway", "run", "--bind", "loopback", "--port", "18789",
]);
assert.deepEqual(
  [0, 1, 2, 3, 4, 5, 20].map(restartDelayMs),
  [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000],
);
assert.equal(gatewayFailureAction({ exitCode: 78 }), "configuration_error");
assert.equal(gatewayFailureAction({ exitCode: null, spawnErrorCode: "ENOENT" }), "missing_binary");
assert.equal(gatewayFailureAction({ exitCode: 1 }), "restart");
assert.equal(gatewayFailureAction({ exitCode: 0 }), "restart");
assert.equal(openClawResponseErrorCode(401, { error: { code: "invalid_api_key", message: "must not be logged" } }), "OPENAI_CREDENTIALS");
assert.equal(openClawResponseErrorCode(401, { error: { message: "Incorrect API key provided: sk-hidden-test-value" } }), "OPENAI_CREDENTIALS");
assert.equal(openClawResponseErrorCode(404, { error: { code: "model_not_found" } }), "OPENAI_MODEL_UNAVAILABLE");
assert.equal(openClawResponseErrorCode(401, null), "OPENCLAW_AUTH_FAILED");
assert.equal(openClawResponseErrorCode(503, null), "OPENCLAW_PROVIDER_ERROR");
assert.equal(
  openClawResponseErrorCode(500, { error: { code: "incomplete_result", message: "secret data must not be surfaced" } }),
  "OPENCLAW_OUTPUT_LIMIT",
);
assert.deepEqual(
  sanitizeOpenClawResponseError(500, { error: { code: "incomplete_result", message: "token Bearer private" } }),
  {
    errorCode: "OPENCLAW_OUTPUT_LIMIT",
    diagnosticCategory: "output_limit",
    errorOrigin: "gateway",
    providerErrorCode: "incomplete_result",
  },
);
assert.deepEqual(
  sanitizeOpenClawResponseError(400, {
    error: {
      code: "model_not_found",
      type: "invalid_request_error",
      message: "Model not found; secret sk-do-not-log, token Bearer abc",
    },
  }),
  {
    errorCode: "OPENAI_MODEL_UNAVAILABLE",
    diagnosticCategory: "model_unavailable",
    errorOrigin: "provider",
    providerErrorCode: "model_not_found",
  },
);
assert.deepEqual(
  sanitizeOpenClawResponseError(400, {
    error: {
      code: "model_not_in_allowlist",
      message: "Model is not in the allowlist",
    },
  }),
  {
    errorCode: "OPENAI_MODEL_UNAVAILABLE",
    diagnosticCategory: "model_unavailable",
    errorOrigin: "gateway",
    providerErrorCode: "model_not_in_allowlist",
  },
);
assert.deepEqual(
  sanitizeOpenClawResponseError(400, {
    error: {
      code: "unsupported_model",
      message: "This model is unavailable; key=private",
    },
  }),
  {
    errorCode: "OPENAI_MODEL_UNAVAILABLE",
    diagnosticCategory: "model_unavailable",
    errorOrigin: "provider",
    providerErrorCode: "unsupported_model",
  },
);
assert.deepEqual(
  sanitizeOpenClawResponseError(400, {
    error: {
      code: "unsupported_parameter",
      message: "Unsupported parameter secret=do-not-log",
    },
  }),
  {
    errorCode: "OPENCLAW_PAYLOAD_INCOMPATIBLE",
    diagnosticCategory: "payload_incompatible",
    errorOrigin: "provider",
    providerErrorCode: "unsupported_parameter",
  },
);
assert.deepEqual(
  sanitizeOpenClawResponseError(400, {
    error: {
      code: "sensitive-arbitrary-value",
      message: "request contained private content",
    },
  }),
  {
    errorCode: "OPENCLAW_REQUEST_REJECTED",
    diagnosticCategory: "request_rejected",
    errorOrigin: "unknown",
  },
);

const reservedVmConfig = JSON.parse(
  readFileSync(new URL("../openclaw.reserved-vm.json", import.meta.url), "utf8"),
);
assert.equal(isValidReservedVmGatewayConfig(reservedVmConfig), true);
assert.equal(reservedVmConfig.agents.defaults.model.primary, OPENCLAW_GPT6_LUNA_MODEL);
assert.ok(reservedVmConfig.agents.defaults.models[OPENCLAW_GPT6_LUNA_MODEL]);
assert.equal(reservedVmConfig.models.providers.openai.apiKey.id, "OPENAI_API_KEY");
assert.equal(isValidReservedVmGatewayConfig({
  gateway: { ...reservedVmConfig.gateway, bind: "lan" },
}), false);

const sharedRuntimeToken = resolveGatewayToken(undefined, () => "test-only-shared-runtime-token");
const inheritedEnvironment = reservedVmApiEnvironment({
  PORT: "8080",
  BASE_PATH: "/api",
  MS_REDIRECT_URI: "https://example.invalid/callback",
}, "/runtime/openclaw.reserved-vm.json", sharedRuntimeToken);
assert.equal(inheritedEnvironment.PORT, "8080");
assert.equal(inheritedEnvironment.BASE_PATH, "/api");
assert.equal(inheritedEnvironment.MS_REDIRECT_URI, "https://example.invalid/callback");
assert.equal(inheritedEnvironment.OPENCLAW_GATEWAY_URL, "http://127.0.0.1:18789");
assert.equal(inheritedEnvironment.OPENCLAW_GATEWAY_LOCAL_MODE, "1");
assert.equal(inheritedEnvironment.OPENCLAW_GATEWAY_TOKEN, sharedRuntimeToken);

let tokenGenerationCount = 0;
assert.equal(
  resolveGatewayToken(undefined, () => {
    tokenGenerationCount += 1;
    return "test-only-generated-token";
  }),
  "test-only-generated-token",
);
assert.equal(tokenGenerationCount, 1);
assert.equal(
  resolveGatewayToken("  configured-test-token  ", () => {
    throw new Error("configured token must not generate a replacement");
  }),
  "configured-test-token",
);
const ephemeralTokenShape = resolveGatewayToken(undefined);
assert.match(ephemeralTokenShape, /^[A-Za-z0-9_-]{43}$/);

const gatewayEnvironment = reservedVmGatewayEnvironment({
  PATH: "/usr/bin",
  HOME: "/home/test",
  TMPDIR: "/tmp",
  NODE_ENV: "production",
  OPENAI_API_KEY: "test-only-openai-key",
  OPENCLAW_GATEWAY_TOKEN: "test-only-gateway-token",
  DATABASE_URL: "test-only-database-url",
  SESSION_SECRET: "test-only-session-secret",
  MS_CLIENT_SECRET: "test-only-microsoft-secret",
}, "/runtime/openclaw.reserved-vm.json", sharedRuntimeToken);
assert.equal(gatewayEnvironment.PATH, "/usr/bin");
assert.equal(gatewayEnvironment.OPENAI_API_KEY, "test-only-openai-key");
assert.equal(gatewayEnvironment.OPENCLAW_GATEWAY_TOKEN, sharedRuntimeToken);
assert.equal(gatewayEnvironment.OPENCLAW_CONFIG_PATH, "/runtime/openclaw.reserved-vm.json");
assert.equal(gatewayEnvironment.OPENCLAW_GATEWAY_PORT, "18789");
assert.equal(gatewayEnvironment.DATABASE_URL, undefined);
assert.equal(gatewayEnvironment.SESSION_SECRET, undefined);
assert.equal(gatewayEnvironment.MS_CLIENT_SECRET, undefined);

console.log("PASS: Reserved VM runner isolates Gateway environment, preserves API env, and uses bounded loopback restart policy");
