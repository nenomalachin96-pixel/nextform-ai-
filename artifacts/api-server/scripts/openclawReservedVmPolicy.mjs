export const OPENCLAW_RESERVED_PORT = 18789;

export function openClawGatewayArgs(port = OPENCLAW_RESERVED_PORT) {
  return ["gateway", "run", "--bind", "loopback", "--port", String(port)];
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
