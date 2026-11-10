import assert from "node:assert/strict";
import {
  gatewayFailureAction,
  openClawGatewayArgs,
  OPENCLAW_RESERVED_PORT,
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

console.log("PASS: Reserved VM OpenClaw supervisor binds loopback and uses bounded restart backoff");
