import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  gatewayFailureAction,
  isLiveModelCheckAuthorized,
  isReadOnlyCatalogCheckAuthorized,
  isValidReservedVmGatewayConfig,
  openClawGatewayArgs,
  openClawResponseErrorCode,
  OPENCLAW_GATEWAY_MODEL_ALIAS,
  OPENCLAW_GPT6_LUNA_MODEL,
  OPENCLAW_LIVE_MODEL_CHECK_MAX_TOKENS,
  OPENCLAW_LIVE_MODEL_CHECK_TIMEOUT_MS,
  OPENCLAW_READONLY_CHECK_TIMEOUT_MS,
  OPENCLAW_RESERVED_PORT,
  resolveGatewayToken,
  reservedVmApiEnvironment,
  reservedVmGatewayEnvironment,
  restartDelayMs,
  sanitizeOpenClawResponseError,
  verifyOpenClawReadOnly,
  verifyOpenClawLiveModel,
} from "../scripts/openclawReservedVmPolicy.mjs";

assert.equal(OPENCLAW_RESERVED_PORT, 18789);
assert.equal(OPENCLAW_GPT6_LUNA_MODEL, "openai/gpt-6-luna");
assert.equal(OPENCLAW_GATEWAY_MODEL_ALIAS, "openclaw/default");
assert.equal(OPENCLAW_READONLY_CHECK_TIMEOUT_MS, 5_000);
assert.equal(OPENCLAW_LIVE_MODEL_CHECK_TIMEOUT_MS, 20_000);
assert.equal(OPENCLAW_LIVE_MODEL_CHECK_MAX_TOKENS, 16);
assert.equal(isReadOnlyCatalogCheckAuthorized({}), false);
assert.equal(isReadOnlyCatalogCheckAuthorized({
  OPENCLAW_ALLOW_AUTHENTICATED_CATALOG_CHECK: "true",
}), false);
assert.equal(isReadOnlyCatalogCheckAuthorized({
  OPENCLAW_ALLOW_AUTHENTICATED_CATALOG_CHECK: "1",
}), true);
assert.equal(isLiveModelCheckAuthorized({}), false);
assert.equal(isLiveModelCheckAuthorized({ OPENCLAW_ALLOW_LIVE_MODEL_CHECK: "true" }), false);
assert.equal(isLiveModelCheckAuthorized({ OPENCLAW_ALLOW_LIVE_MODEL_CHECK: "1" }), true);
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
for (const value of [false, undefined, null, "true", "false", 1, 0, {}, []]) {
  const config = structuredClone(reservedVmConfig);
  config.gateway.http.endpoints.chatCompletions.enabled = value;
  assert.equal(isValidReservedVmGatewayConfig(config), false,
    "only explicit boolean true enables chat completions");
}
for (const missing of ["http", "endpoints", "chatCompletions"]) {
  const config = structuredClone(reservedVmConfig);
  if (missing === "http") delete config.gateway.http;
  else if (missing === "endpoints") delete config.gateway.http.endpoints;
  else delete config.gateway.http.endpoints.chatCompletions;
  assert.equal(isValidReservedVmGatewayConfig(config), false);
}
for (const endpoint of [null, false, true, "enabled", 1, []]) {
  const config = structuredClone(reservedVmConfig);
  config.gateway.http.endpoints.chatCompletions = endpoint;
  assert.equal(isValidReservedVmGatewayConfig(config), false,
    "a malformed endpoint cannot satisfy explicit enablement");
}
for (const [field, value] of [
  ["mode", "remote"], ["port", 18790], ["bind", "lan"], ["auth", { mode: "none" }],
]) {
  const config = structuredClone(reservedVmConfig);
  config.gateway[field] = value;
  assert.equal(isValidReservedVmGatewayConfig(config), false);
}
console.log("PASS: config requires explicit chat endpoint enablement and retains local/port/bind/token restrictions");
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

const readonlyRequests = [];
await assert.rejects(
  () => verifyOpenClawReadOnly({
    token: "test-only-not-authorized-token",
    fetchImpl: async () => {
      throw new Error("unauthorized diagnostics must not make requests");
    },
  }),
  (error: unknown) => (error as Error).message === "OPENCLAW_DIAGNOSTIC_AUTHORIZATION_REQUIRED",
);
const readonlyReport = await verifyOpenClawReadOnly({
  authorized: true,
  token: "test-only-authorized-gateway-token",
  fetchImpl: async (input, init) => {
    readonlyRequests.push({ url: String(input), init });
    assert.equal(init.method, "GET");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-only-authorized-gateway-token");
    assert.equal(init.redirect, "manual");
    assert.equal(init.signal instanceof AbortSignal, true);
    if (String(input).endsWith("/health")) {
      return new Response(JSON.stringify({ status: "live" }), { status: 200 });
    }
    assert.equal(String(input), "http://127.0.0.1:18789/v1/models");
    return new Response(JSON.stringify({
      object: "list",
      data: [{ id: "openclaw/default" }, { id: "openclaw/main" }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  },
});
assert.deepEqual(readonlyRequests.map(({ url }) => url), [
  "http://127.0.0.1:18789/health",
  "http://127.0.0.1:18789/v1/models",
]);
assert.equal(readonlyReport.gatewayHealth.provesAuthentication, false);
assert.equal(readonlyReport.modelCatalog.authenticationConfirmed, true);
assert.deepEqual(readonlyReport.modelCatalog.advertisedModelIds, ["openclaw/default", "openclaw/main"]);
assert.equal(readonlyReport.model.gatewayAliasAdvertised, true);
assert.equal(readonlyReport.model.providerModelAdvertised, false);
assert.equal(readonlyReport.model.effectiveProviderAvailability, "not_verified");
assert.equal(readonlyReport.requestPolicy.chatCompletionsRequested, false);
assert.doesNotMatch(JSON.stringify(readonlyReport), /test-only-authorized-gateway-token/);
assert.equal(readonlyRequests.some(({ url }) => url.includes("/v1/chat/completions")), false);

const rejectedCatalogReport = await verifyOpenClawReadOnly({
  authorized: true,
  token: "test-only-rejected-gateway-token",
  fetchImpl: async (input) => new Response(
    String(input).endsWith("/health") ? JSON.stringify({ status: "live" }) : JSON.stringify({ error: "unauthorized" }),
    { status: String(input).endsWith("/health") ? 200 : 401 },
  ),
});
assert.equal(rejectedCatalogReport.gatewayHealth.status, "passed");
assert.equal(rejectedCatalogReport.gatewayHealth.provesAuthentication, false);
assert.equal(rejectedCatalogReport.modelCatalog.authenticationConfirmed, false);
assert.equal(rejectedCatalogReport.modelCatalog.errorCode, "OPENCLAW_AUTH_FAILED");
assert.equal(rejectedCatalogReport.model.effectiveProviderAvailability, "not_verified");

let liveModelFetchCount = 0;
await assert.rejects(
  () => verifyOpenClawLiveModel({
    token: "test-only-not-authorized-token",
    fetchImpl: async () => {
      liveModelFetchCount += 1;
      throw new Error("unauthorized live model check must not make requests");
    },
  }),
  (error: unknown) => (error as Error).message === "OPENCLAW_LIVE_MODEL_AUTHORIZATION_REQUIRED",
);
assert.equal(liveModelFetchCount, 0, "no inference request is made without explicit authorization");

const authorizationDirectory = mkdtempSync(join(tmpdir(), "openclaw-offline-authorization-"));
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {
  liveModelFetchCount += 1;
  throw new Error("no fallback to global fetch is allowed");
};
let authorizationSequence = 0;
function fixtureAuthorization() {
  const path = join(authorizationDirectory, `${authorizationSequence++}.json`);
  writeFileSync(path, JSON.stringify({
    globalConsumptionState: "available", executionState: "approved",
    prompt: "Reply with exactly the word READY", maxOutputTokens: 16,
    automaticRetryAllowed: false, providerFallbackAllowed: false,
  }));
  return path;
}
try {
  const path = fixtureAuthorization();
  const before = readFileSync(path, "utf8");
  const fetchImpl = async () => {
    liveModelFetchCount += 1;
    throw new Error("unsupported contract must never dispatch");
  };
  const reports = await Promise.all(Array.from({ length: 8 }, () =>
    verifyOpenClawLiveModel({
      authorized: true,
      authorizationPath: path,
      token: "test-only-authorized-gateway-token",
      fetchImpl,
      OPENCLAW_ALLOW_LIVE_MODEL_CHECK: "1",
      // An unrecognized caller-supplied assertion must not enable capability.
      singleProviderRequestGuaranteed: true,
    })));
  for (const report of reports) {
    assert.equal(report.status, "blocked");
    assert.equal(report.errorCode, "OPENCLAW_LIVE_CONTRACT_UNSUPPORTED");
    assert.equal(report.attempted, false);
    assert.equal(report.clientHttpAttempts, 0);
    assert.equal(report.providerRequestCount, null);
    assert.equal(report.providerRequestObservation, "not_observable");
    assert.equal(report.outputBudget.requestedPerResponseMaxTokens, 16);
    assert.equal(report.outputBudget.includesReasoningTokens, true);
    assert.equal(report.outputBudget.totalExecutionMaxTokens, null);
    assert.equal(report.outputBudget.totalExecutionLimitGuaranteed, false);
    assert.equal(report.contract.singleProviderRequestGuaranteed, false);
    assert.equal(report.contract.internalRecoveryDisabled, false);
    assert.equal(report.contract.remoteCancellationGuaranteed, false);
    assert.deepEqual(report.abort, { requested: false, remoteOutcome: "not_observed" });
    assert.equal("requestPolicy" in report, false, "no misleading retries:0 end-to-end claim");
    assert.doesNotMatch(JSON.stringify(report), /test-only-authorized-gateway-token/);
  }
  assert.equal(liveModelFetchCount, 0);
  assert.equal(readFileSync(path, "utf8"), before, "blocked check does not consume or reset approval");
  assert.equal(existsSync(`${path}.lock`), false, "capability gate runs before ledger claim");
  assert.equal(OPENCLAW_LIVE_MODEL_CHECK_TIMEOUT_MS, 20_000, "timeout remains unchanged");
  const reportWithoutCredentialAccess = await verifyOpenClawLiveModel({
    authorized: true,
    get token() { throw new Error("unsupported check must not read credentials"); },
    get authorizationPath() { throw new Error("unsupported check must not access a ledger"); },
  });
  assert.equal(reportWithoutCredentialAccess.errorCode, "OPENCLAW_LIVE_CONTRACT_UNSUPPORTED");
} finally {
  globalThis.fetch = originalFetch;
  rmSync(authorizationDirectory, { recursive: true, force: true });
}

console.log("PASS: catalog remains non-generative; explicit opt-in cannot bypass unsupported READY contract");
