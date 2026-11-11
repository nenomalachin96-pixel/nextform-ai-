import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  gatewayFailureAction,
  isValidReservedVmGatewayConfig,
  openClawGatewayArgs,
  OPENCLAW_GATEWAY_MODEL_ALIAS,
  OPENCLAW_SMOKE_MAX_TOKENS,
  OPENCLAW_SMOKE_TIMEOUT_MS,
  sanitizeOpenClawResponseError,
  OPENCLAW_RESERVED_PORT,
  resolveGatewayToken,
  reservedVmApiEnvironment,
  reservedVmGatewayEnvironment,
  restartDelayMs,
} from "./openclawReservedVmPolicy.mjs";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const apiEntry = resolve(packageRoot, "dist/index.mjs");
const gatewayConfig = resolve(packageRoot, "openclaw.reserved-vm.json");
const require = createRequire(import.meta.url);

let apiEnv;
let runtimeGatewayToken;
let apiProcess;
let gatewayProcess;
let restartTimer;
let restartCount = 0;
let gatewayStartedAt = 0;
let stopping = false;
let smokeTestRunning = false;

function resolveOpenClawCli() {
  try {
    return require.resolve("openclaw/cli-entry");
  } catch {
    return null;
  }
}

function runPreflight() {
  let gatewayConfigValid = false;
  try {
    gatewayConfigValid = isValidReservedVmGatewayConfig(
      JSON.parse(readFileSync(gatewayConfig, "utf8")),
    );
  } catch {
    gatewayConfigValid = false;
  }

  const apiBuildReady = existsSync(apiEntry);
  const gatewayCliPath = resolveOpenClawCli();
  const gatewayExecutableAvailable = Boolean(gatewayCliPath && existsSync(gatewayCliPath));
  const blockers = [];
  if (!apiBuildReady) blockers.push("api_build_required");
  if (!gatewayConfigValid) blockers.push("gateway_config_invalid");
  if (!gatewayExecutableAvailable) blockers.push("openclaw_binary_missing");

  process.stdout.write(`${JSON.stringify({
    check: "reserved_vm_runner_preflight",
    apiBuildReady,
    gatewayConfigValid,
    gatewayExecutableAvailable,
    gatewayBind: "loopback",
    gatewayPort: OPENCLAW_RESERVED_PORT,
    tokenInspected: false,
    blockers,
  })}\n`);

  if (!apiBuildReady || !gatewayConfigValid) process.exitCode = 1;
  else if (!gatewayExecutableAvailable) process.exitCode = 2;
}

function log(event, fields = {}) {
  process.stdout.write(`${JSON.stringify({
    service: "nextform-api-openclaw",
    event,
    at: new Date().toISOString(),
    ...fields,
  })}\n`);
}

function childIsRunning(child) {
  return Boolean(child && child.exitCode === null && child.signalCode === null);
}

function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  process.exitCode = exitCode;

  for (const child of [gatewayProcess, apiProcess]) {
    if (childIsRunning(child)) child.kill("SIGTERM");
  }

  const forceTimer = setTimeout(() => {
    for (const child of [gatewayProcess, apiProcess]) {
      if (childIsRunning(child)) child.kill("SIGKILL");
    }
  }, 10_000);
  forceTimer.unref();
}

function scheduleGatewayRestart(action, fields = {}) {
  if (stopping || restartTimer) return;
  if (action !== "restart") {
    log("gateway_start_stopped", { reason: action, ...fields });
    return;
  }
  const delayMs = restartDelayMs(restartCount++);
  log("gateway_restart_scheduled", { delayMs, ...fields });
  restartTimer = setTimeout(() => {
    restartTimer = undefined;
    startGateway();
  }, delayMs);
  restartTimer.unref();
}

function startGateway() {
  if (stopping || !runtimeGatewayToken) return;
  if (!existsSync(gatewayConfig)) {
    log("gateway_start_stopped", { reason: "configuration_file_missing" });
    return;
  }
  const gatewayCliPath = resolveOpenClawCli();
  if (!gatewayCliPath || !existsSync(gatewayCliPath)) {
    log("gateway_start_stopped", { reason: "openclaw_binary_missing" });
    return;
  }

  let settled = false;
  const gatewayEnv = reservedVmGatewayEnvironment(process.env, gatewayConfig, runtimeGatewayToken);
  const child = spawn(
    process.execPath,
    [gatewayCliPath, ...openClawGatewayArgs()],
    {
      env: gatewayEnv,
      stdio: "ignore",
      windowsHide: true,
    },
  );
  gatewayProcess = child;

  child.once("spawn", () => {
    gatewayStartedAt = Date.now();
    log("gateway_started", {
      bind: "127.0.0.1",
      port: OPENCLAW_RESERVED_PORT,
      openAIKeyPresent: Boolean(gatewayEnv.OPENAI_API_KEY?.trim()),
    });
  });

  const onEnd = (exitCode, signal, spawnErrorCode) => {
    if (settled) return;
    settled = true;
    if (stopping) return;
    if (gatewayStartedAt && Date.now() - gatewayStartedAt >= 60_000) restartCount = 0;
    gatewayStartedAt = 0;
    const action = gatewayFailureAction({ exitCode, spawnErrorCode });
    log("gateway_stopped", {
      action,
      exitCode,
      signal,
      ...(spawnErrorCode ? { spawnErrorCode } : {}),
    });
    scheduleGatewayRestart(action, { exitCode, signal });
  };

  child.once("error", (error) => {
    onEnd(null, null, error.code ?? "UNKNOWN");
  });
  child.once("close", (code, signal) => {
    onEnd(code, signal, undefined);
  });
}

function startRunner() {
  runtimeGatewayToken = resolveGatewayToken(process.env.OPENCLAW_GATEWAY_TOKEN);
  apiEnv = reservedVmApiEnvironment(process.env, gatewayConfig, runtimeGatewayToken);
  if (!existsSync(apiEntry)) {
    log("api_start_stopped", { reason: "build_required" });
    process.exitCode = 78;
    return;
  }

  process.on("SIGINT", () => stop(0));
  process.on("SIGTERM", () => stop(0));
  process.on("SIGUSR1", () => {
    void verifyOpenClawOnce();
  });
  apiProcess = spawn(process.execPath, [apiEntry], {
    env: apiEnv,
    stdio: "inherit",
    windowsHide: true,
  });

  apiProcess.once("error", () => {
    log("api_start_failed", { code: "API_PROCESS_START_FAILED" });
    stop(1);
  });
  apiProcess.once("exit", (code, signal) => {
    if (stopping) return;
    log("api_stopped", { exitCode: code, signal });
    stop(code === 0 ? 1 : code ?? 1);
  });

  startGateway();
}

function sanitizeVerificationError(error) {
  const name = error && typeof error === "object" && "name" in error
    ? String(error.name)
    : "";
  return name === "TimeoutError" || name === "AbortError"
    ? "OPENCLAW_TIMEOUT"
    : "OPENCLAW_UNREACHABLE";
}

async function verifyOpenClawOnce() {
  if (smokeTestRunning) {
    log("gateway_smoke_test_skipped", { reason: "already_running" });
    return;
  }
  smokeTestRunning = true;
  try {
    const baseUrl = `http://127.0.0.1:${OPENCLAW_RESERVED_PORT}`;
    const headers = {
      Authorization: `Bearer ${runtimeGatewayToken}`,
      Accept: "application/json",
    };
    let health;
    try {
      health = await fetch(`${baseUrl}/health`, {
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(5_000),
      });
    } catch (error) {
      log("gateway_health_check", { status: "failed", errorCode: sanitizeVerificationError(error) });
      return;
    }
    await health.body?.cancel().catch(() => undefined);
    if (!health.ok) {
      log("gateway_health_check", {
        status: "failed",
        httpStatus: health.status,
        errorCode: health.status === 401 || health.status === 403
          ? "OPENCLAW_AUTH_FAILED"
          : "OPENCLAW_HEALTH_FAILED",
      });
      return;
    }
    log("gateway_health_check", { status: "passed", httpStatus: health.status });

    let authCheck;
    try {
      authCheck = await fetch(`${baseUrl}/v1/models`, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(5_000),
      });
    } catch (error) {
      log("gateway_auth_check", { status: "failed", errorCode: sanitizeVerificationError(error) });
      return;
    }
    const authPayload = await authCheck.json().catch(() => null);
    await authCheck.body?.cancel().catch(() => undefined);
    if (!authCheck.ok) {
      log("gateway_auth_check", {
        status: "failed",
        httpStatus: authCheck.status,
        ...sanitizeOpenClawResponseError(authCheck.status, authPayload),
      });
      return;
    }
    const advertisedModels = Array.isArray(authPayload?.data)
      ? authPayload.data
        .map((entry) => entry && typeof entry === "object" ? entry.id : null)
        .filter((id) => typeof id === "string")
      : [];
    log("gateway_auth_check", {
      status: "passed",
      httpStatus: authCheck.status,
      defaultAliasListed: advertisedModels.includes(OPENCLAW_GATEWAY_MODEL_ALIAS),
    });

    const startedAt = Date.now();
    try {
      const response = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        redirect: "manual",
        body: JSON.stringify({
          model: OPENCLAW_GATEWAY_MODEL_ALIAS,
          messages: [{
            role: "user",
            content: "Reply with only OK. Do not call tools or perform any action.",
          }],
           max_tokens: OPENCLAW_SMOKE_MAX_TOKENS,
          tools: [],
          tool_choice: "none",
          stream: false,
        }),
        signal: AbortSignal.timeout(OPENCLAW_SMOKE_TIMEOUT_MS),
      });
      const result = await response.json().catch(() => null);
      const text = result?.choices?.[0]?.message?.content;
      log("gateway_smoke_request", {
        status: response.ok && typeof text === "string" && text.trim() ? "passed" : "failed",
        model: OPENCLAW_GATEWAY_MODEL_ALIAS,
        httpStatus: response.status,
        latencyMs: Date.now() - startedAt,
        ...(!response.ok
          ? sanitizeOpenClawResponseError(response.status, result)
          : typeof text !== "string" || !text.trim()
            ? {
                errorCode: "OPENCLAW_EMPTY_RESPONSE",
                diagnosticCategory: "empty_response",
                errorOrigin: "unknown",
              }
            : {}),
      });
    } catch (error) {
      log("gateway_smoke_request", {
        status: "failed",
        model: OPENCLAW_GATEWAY_MODEL_ALIAS,
        latencyMs: Date.now() - startedAt,
        errorCode: sanitizeVerificationError(error),
        diagnosticCategory: "transport",
        errorOrigin: "gateway",
      });
    }
  } finally {
    smokeTestRunning = false;
  }
}

if (process.argv.includes("--check")) runPreflight();
else startRunner();
