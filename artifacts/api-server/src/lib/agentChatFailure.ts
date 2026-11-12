const SAFE_AGENT_CHAT_ERROR_CODES = new Set([
  "AI_INPUT_LIMIT", "AI_TIMEOUT", "LOCAL_RATE_LIMIT", "OPENAI_CREDENTIALS",
  "OPENAI_ACCESS_DENIED", "OPENAI_EMPTY_RESPONSE", "OPENAI_MODEL_UNAVAILABLE",
  "OPENAI_TRUNCATED", "OPENAI_REFUSAL", "OPENAI_PROVIDER_ERROR", "OPENAI_RESPONSE_FORMAT",
  "OPENAI_OUTPUT_TRUNCATED", "OPENAI_OUTPUT_REFUSED",
  "OPENAI_REQUEST_REJECTED", "OPENAI_NOT_CONFIGURED", "OPENAI_QUOTA_INSUFFICIENT",
  "OPENAI_RATE_LIMIT", "OPENAI_UNAVAILABLE", "OPENAI_USAGE_MISSING",
  "OPENCLAW_NOT_CONFIGURED", "OPENCLAW_URL_INVALID", "OPENCLAW_AUTH_FAILED",
  "OPENCLAW_RATE_LIMIT", "OPENCLAW_GATEWAY_ERROR", "OPENCLAW_ENDPOINT_ERROR",
  "OPENCLAW_REDIRECT_REJECTED", "OPENCLAW_TIMEOUT", "OPENCLAW_UNREACHABLE",
  "OPENCLAW_INVALID_RESPONSE", "OPENCLAW_EMPTY_RESPONSE", "OPENCLAW_OUTPUT_LIMIT",
]);

export function sanitizedAgentChatFailure(
  provider: string,
  error: unknown,
): { provider: "openai" | "openclaw" | "unknown"; errorCode: string } {
  const rawCode = error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
  return {
    provider: provider === "openai" || provider === "openclaw" ? provider : "unknown",
    errorCode: typeof rawCode === "string" && SAFE_AGENT_CHAT_ERROR_CODES.has(rawCode)
      ? rawCode
      : "AI_REQUEST_FAILED",
  };
}
