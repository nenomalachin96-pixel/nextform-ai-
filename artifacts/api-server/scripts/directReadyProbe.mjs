import { fileURLToPath } from "node:url";
import { isAbsolute, resolve } from "node:path";
import { claimReadyAuthorization, READY_AUTHORIZATION_PATH, READY_PROMPT } from "./openclawLiveAuthorization.mjs";

export const DIRECT_READY_MODEL = "gpt-6-luna";
export const DIRECT_READY_SCOPE = "nextform.direct-openai.ready.v1";
export const DIRECT_READY_PATH = fileURLToPath(new URL("../../../.local/direct-openai-ready-authorization.json", import.meta.url));
const safeErrors = new Set([
  "OPENAI_NOT_CONFIGURED", "OPENAI_CREDENTIALS", "OPENAI_ACCESS_DENIED",
  "OPENAI_QUOTA_INSUFFICIENT", "OPENAI_RATE_LIMIT", "OPENAI_MODEL_UNAVAILABLE",
  "OPENAI_REQUEST_REJECTED", "OPENAI_PROVIDER_ERROR", "OPENAI_INVALID_RESPONSE",
  "OPENAI_EMPTY_RESPONSE", "OPENAI_TRUNCATED", "OPENAI_REFUSAL",
  "OPENAI_RESPONSE_FORMAT", "OPENAI_USAGE_MISSING", "AI_TIMEOUT",
]);

// This module never creates approval, changes settings or chooses another model.
// The caller supplies the actual adapter; tests supply only synthetic callbacks.
export async function runDirectReadyProbe({ authorizationPath = DIRECT_READY_PATH, sourceCommit, complete }) {
  const base = { requestedModel: DIRECT_READY_MODEL, requestAttempts: 0 };
  if (!isAbsolute(authorizationPath) || resolve(authorizationPath) === resolve(READY_AUTHORIZATION_PATH)
    || !/^[a-f0-9]{40}$/.test(sourceCommit ?? "") || typeof complete !== "function") {
    return { ...base, status: "blocked", errorCode: "DIRECT_READY_PREFLIGHT_BLOCKED" };
  }
  let finish;
  try {
    finish = await claimReadyAuthorization(authorizationPath, ledger => {
      const approvedAt = Date.parse(ledger.approvedAt);
      const expiresAt = Date.parse(ledger.expiresAt);
      const now = Date.now();
      return ledger.scope === DIRECT_READY_SCOPE && ledger.sourceCommit === sourceCommit
        && ledger.provider === "openai" && ledger.model === DIRECT_READY_MODEL
        && ledger.reasoningEffort === "none"
        && ledger.endpoint === "https://api.openai.com/v1/chat/completions"
        && /^[a-f0-9-]{36}$/.test(ledger.authorizationId ?? "")
        && Number.isFinite(approvedAt) && Number.isFinite(expiresAt)
        && approvedAt <= now && now < expiresAt
        && expiresAt > approvedAt && expiresAt - approvedAt <= 24 * 60 * 60 * 1000;
    });
  } catch {
    return { ...base, status: "blocked", errorCode: "DIRECT_READY_AUTHORIZATION_BLOCKED" };
  }
  let requestAttempts = 0;
  let report;
  try {
    const result = await complete({
      model: DIRECT_READY_MODEL,
      maxTokens: 16,
      messages: [{ role: "user", content: READY_PROMPT }],
      onProviderRequest() {
        if (requestAttempts !== 0) throw new Error("DIRECT_READY_REQUEST_ALREADY_USED");
        requestAttempts++;
      },
    });
    if (requestAttempts !== 1 || result?.content !== "READY"
      || !Number.isSafeInteger(result.inputTokens) || result.inputTokens < 0
      || !Number.isSafeInteger(result.outputTokens) || result.outputTokens < 0 || result.outputTokens > 16) {
      report = { ...base, requestAttempts, status: "uncertain", errorCode: "DIRECT_READY_RESULT_UNEXPECTED" };
    } else {
      report = { ...base, requestAttempts, status: "passed", reply: "READY",
        inputTokens: result.inputTokens, outputTokens: result.outputTokens };
    }
  } catch (error) {
    report = { ...base, requestAttempts, status: "uncertain",
      errorCode: safeErrors.has(error?.code) ? error.code : "DIRECT_READY_FAILED" };
  }
  try {
    await finish({ status: report.status === "passed" ? "passed" : "uncertain" });
  } catch {
    return { ...base, requestAttempts, status: "uncertain", errorCode: "DIRECT_READY_STORAGE_FAILED" };
  }
  return report;
}
