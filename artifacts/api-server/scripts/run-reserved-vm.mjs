import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  gatewayFailureAction,
  isValidReservedVmGatewayConfig,
  openClawGatewayArgs,
  OPENCLAW_RESERVED_PORT,
  reservedVmApiEnvironment,
  reservedVmGatewayEnvironment,
  restartDelayMs,
} from "./openclawReservedVmPolicy.mjs";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const apiEntry = resolve(packageRoot, "dist/index.mjs");
const gatewayConfig = resolve(packageRoot, "openclaw.reserved-vm.json");
const require = createRequire(import.meta.url);

let apiEnv;
let apiProcess;
let gatewayProcess;
let restartTimer;
let restartCount = 0;
let gatewayStartedAt = 0;
let stopping = false;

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
  if (stopping || !process.env.OPENCLAW_GATEWAY_TOKEN?.trim()) return;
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
  const child = spawn(
    process.execPath,
    [gatewayCliPath, ...openClawGatewayArgs()],
    {
      env: reservedVmGatewayEnvironment(process.env, gatewayConfig),
      stdio: "ignore",
      windowsHide: true,
    },
  );
  gatewayProcess = child;

  child.once("spawn", () => {
    gatewayStartedAt = Date.now();
    log("gateway_started", { bind: "127.0.0.1", port: OPENCLAW_RESERVED_PORT });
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
  apiEnv = reservedVmApiEnvironment(process.env, gatewayConfig);
  if (!existsSync(apiEntry)) {
    log("api_start_stopped", { reason: "build_required" });
    process.exitCode = 78;
    return;
  }

  process.on("SIGINT", () => stop(0));
  process.on("SIGTERM", () => stop(0));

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

  if (process.env.OPENCLAW_GATEWAY_TOKEN?.trim()) {
    startGateway();
  } else {
    log("gateway_autostart_skipped", {
      reason: "missing_configuration",
      missingSecrets: ["OPENCLAW_GATEWAY_TOKEN"],
    });
  }
}

if (process.argv.includes("--check")) runPreflight();
else startRunner();
