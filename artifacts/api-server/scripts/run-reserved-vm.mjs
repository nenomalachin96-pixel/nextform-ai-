import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  gatewayFailureAction,
  isLiveModelCheckAuthorized,
  isReadOnlyCatalogCheckAuthorized,
  isValidReservedVmGatewayConfig,
  openClawGatewayArgs,
  OPENCLAW_RESERVED_PORT,
  OPENCLAW_LIVE_CONTRACT_BLOCK_CODE,
  resolveGatewayToken,
  reservedVmApiEnvironment,
  reservedVmGatewayEnvironment,
  restartDelayMs,
  verifyOpenClawReadOnly,
  verifyOpenClawLiveModel,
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
let readOnlyCheckRunning = false;
let liveModelCheckRunning = false;
let liveModelCheckHandled = false;

function resolveOpenClawCli() {
  try {
    return require.resolve("openclaw/cli-entry");
  } catch {
    return null;
  }
}

function gatewayConfigurationValid() {
  try {
    return isValidReservedVmGatewayConfig(
      JSON.parse(readFileSync(gatewayConfig, "utf8")),
    );
  } catch {
    return false;
  }
}

function runPreflight() {
  const gatewayConfigValid = gatewayConfigurationValid();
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
  if (!gatewayConfigurationValid()) {
    log("gateway_start_stopped", { reason: "gateway_config_invalid" });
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
  // Pure startup evidence from the imported policy; never runs a diagnostic.
  log("runtime_safety_policy_loaded", {
    pid: process.pid,
    policy: OPENCLAW_LIVE_CONTRACT_BLOCK_CODE,
    liveModelCheckSupported: false,
    scheduledOutlookEnabled: process.env.NODE_ENV === "production"
      || process.env.NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC === "1",
    webhookWorkerEnabled: process.env.NODE_ENV === "production"
      || process.env.NEXTFORM_ENABLE_WEBHOOK_WORKER === "1",
    liveOptInEnabled: isLiveModelCheckAuthorized(process.env),
  });
  runtimeGatewayToken = resolveGatewayToken(process.env.OPENCLAW_GATEWAY_TOKEN);
  apiEnv = reservedVmApiEnvironment(process.env, gatewayConfig, runtimeGatewayToken);
  if (!existsSync(apiEntry)) {
    log("api_start_stopped", { reason: "build_required" });
    process.exitCode = 78;
    return;
  }

  process.on("SIGINT", () => stop(0));
  process.on("SIGTERM", () => stop(0));
  // Authorize a read-only check by setting OPENCLAW_ALLOW_AUTHENTICATED_CATALOG_CHECK=1
  // before starting the local runner, then send SIGUSR1 once to the runner PID.
  // The runtime token stays in memory and is never written to the diagnostic report.
  process.on("SIGUSR1", () => void verifyOpenClawReadOnlyOnce());
  // A separate opt-in plus one SIGUSR2 authorizes one billable, neutral inference request.
  // The authorization is consumed on the first attempt and is never retried automatically.
  process.on("SIGUSR2", () => void verifyOpenClawLiveModelOnce());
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

async function verifyOpenClawReadOnlyOnce() {
  if (!isReadOnlyCatalogCheckAuthorized(process.env)) {
    log("gateway_readonly_check_skipped", { reason: "explicit_authorization_required" });
    return;
  }
  if (readOnlyCheckRunning) {
    log("gateway_readonly_check_skipped", { reason: "already_running" });
    return;
  }
  readOnlyCheckRunning = true;
  try {
    const report = await verifyOpenClawReadOnly({
      authorized: true,
      token: runtimeGatewayToken,
    });
    log("gateway_readonly_check", report);
  } finally {
    readOnlyCheckRunning = false;
  }
}

async function verifyOpenClawLiveModelOnce() {
  if (!isLiveModelCheckAuthorized(process.env)) {
    log("gateway_live_model_check_skipped", { reason: "explicit_authorization_required" });
    return;
  }
  if (liveModelCheckHandled) {
    log("gateway_live_model_check_skipped", { reason: "check_already_handled" });
    return;
  }
  if (liveModelCheckRunning) {
    log("gateway_live_model_check_skipped", { reason: "already_running" });
    return;
  }
  liveModelCheckHandled = true;
  liveModelCheckRunning = true;
  try {
    const report = await verifyOpenClawLiveModel({
      authorized: true,
      token: runtimeGatewayToken,
    });
    log("gateway_live_model_check", report);
  } catch (error) {
    const reason = error instanceof Error && [
      "OPENCLAW_LIVE_MODEL_AUTHORIZATION_REQUIRED",
      "OPENCLAW_TOKEN_REQUIRED",
      "OPENCLAW_LIVE_AUTHORIZATION_LOCKED",
      "OPENCLAW_LIVE_AUTHORIZATION_BLOCKED",
      "OPENCLAW_LIVE_AUTHORIZATION_STORAGE_FAILED",
      "FETCH_UNAVAILABLE",
    ].includes(error.message)
      ? error.message
      : "LIVE_MODEL_CHECK_FAILED";
    log("gateway_live_model_check", {
      status: reason === "OPENCLAW_LIVE_AUTHORIZATION_STORAGE_FAILED"
        || reason === "LIVE_MODEL_CHECK_FAILED" ? "uncertain" : "not_run",
      evidence: "live_model_guard",
      errorCode: reason,
    });
  } finally {
    liveModelCheckRunning = false;
  }
}

if (process.argv.includes("--check")) runPreflight();
else startRunner();
