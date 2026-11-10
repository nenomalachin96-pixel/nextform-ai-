export const OPENCLAW_RESERVED_PORT = 18789;

export function openClawGatewayArgs(port = OPENCLAW_RESERVED_PORT) {
  return ["gateway", "run", "--bind", "loopback", "--port", String(port)];
}

export function reservedVmApiEnvironment(baseEnvironment, configPath) {
  return {
    ...baseEnvironment,
    OPENCLAW_GATEWAY_LOCAL_MODE: "1",
    OPENCLAW_GATEWAY_URL: `http://127.0.0.1:${OPENCLAW_RESERVED_PORT}`,
    OPENCLAW_GATEWAY_PORT: String(OPENCLAW_RESERVED_PORT),
    OPENCLAW_CONFIG_PATH: configPath,
  };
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
