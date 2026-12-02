const SAFE_AGENT_CHAT_ERROR_CODES = new Set([
  "AI_INPUT_LIMIT", "AI_TIMEOUT", "LOCAL_RATE_LIMIT", "OPENAI_CREDENTIALS",
  "OPENAI_ACCESS_DENIED", "OPENAI_EMPTY_RESPONSE", "OPENAI_MODEL_UNAVAILABLE",
  "OPENAI_TRUNCATED", "OPENAI_REFUSAL", "OPENAI_PROVIDER_ERROR", "OPENAI_RESPONSE_FORMAT",
  "OPENAI_OUTPUT_TRUNCATED", "OPENAI_OUTPUT_REFUSED",
  "OPENAI_REQUEST_REJECTED", "OPENAI_NOT_CONFIGURED", "OPENAI_QUOTA_INSUFFICIENT",
  "OPENAI_RATE_LIMIT", "OPENAI_UNAVAILABLE", "OPENAI_USAGE_MISSING",
]);

export function sanitizedAgentChatFailure(
  provider: string,
  error: unknown,
): { provider: "openai" | "unknown"; errorCode: string } {
  const rawCode = error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
  return {
    provider: provider === "openai" ? provider : "unknown",
    errorCode: typeof rawCode === "string" && SAFE_AGENT_CHAT_ERROR_CODES.has(rawCode)
      ? rawCode
      : "AI_REQUEST_FAILED",
  };
}
