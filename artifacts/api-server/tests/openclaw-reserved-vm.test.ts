import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  gatewayFailureAction,
  isValidReservedVmGatewayConfig,
  openClawGatewayArgs,
  OPENCLAW_RESERVED_PORT,
  reservedVmApiEnvironment,
  restartDelayMs,
} from "../scripts/openclawReservedVmPolicy.mjs";

assert.equal(OPENCLAW_RESERVED_PORT, 18789);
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

const reservedVmConfig = JSON.parse(
  readFileSync(new URL("../openclaw.reserved-vm.json", import.meta.url), "utf8"),
);
assert.equal(isValidReservedVmGatewayConfig(reservedVmConfig), true);
assert.equal(isValidReservedVmGatewayConfig({
  gateway: { ...reservedVmConfig.gateway, bind: "lan" },
}), false);

const inheritedEnvironment = reservedVmApiEnvironment({
  PORT: "8080",
  BASE_PATH: "/api",
  MS_REDIRECT_URI: "https://example.invalid/callback",
}, "/runtime/openclaw.reserved-vm.json");
assert.equal(inheritedEnvironment.PORT, "8080");
assert.equal(inheritedEnvironment.BASE_PATH, "/api");
assert.equal(inheritedEnvironment.MS_REDIRECT_URI, "https://example.invalid/callback");
assert.equal(inheritedEnvironment.OPENCLAW_GATEWAY_URL, "http://127.0.0.1:18789");
assert.equal(inheritedEnvironment.OPENCLAW_GATEWAY_LOCAL_MODE, "1");

console.log("PASS: Reserved VM runner preserves API environment, validates local-only config, and uses bounded loopback restart policy");
