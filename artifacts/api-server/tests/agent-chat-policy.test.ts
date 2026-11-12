import assert from "node:assert/strict";
import { AGENT_CHAT_ACTIVE_LEASE_MS, OPENCLAW_CHAT_TIMEOUT_MS } from "../src/lib/agentChatLimits";
import { sanitizedAgentChatFailure } from "../src/lib/agentChatFailure";
import {
  AGENT_CHAT_RESPONSE_POLICY,
  appendAgentChatResponsePolicy,
} from "../src/lib/agentChatPolicy";

assert.match(AGENT_CHAT_RESPONSE_POLICY, /one to four short sentences/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /Skip greetings, preambles, theory, repeated summaries, and long lists/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /one specific question/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /up to three short essential questions/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /at most three brief bullets/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /at most one clear next action/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /compact reviewable preview/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /explicit confirmation/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /Italian or Spanish/i);
assert.match(AGENT_CHAT_RESPONSE_POLICY, /never grant permissions/i);

const fullPrompt = appendAgentChatResponsePolicy("Agent-specific instructions.\n\nReference data.");
assert.ok(fullPrompt.startsWith("Agent-specific instructions."));
assert.ok(fullPrompt.includes("Reference data."));
assert.ok(fullPrompt.endsWith(AGENT_CHAT_RESPONSE_POLICY), "the global policy must override verbose agent-specific instructions in both normal and retry prompts");

const timeoutDiagnostic = sanitizedAgentChatFailure("openclaw", Object.assign(
  new Error("private request and provider response must not be logged"),
  { code: "OPENCLAW_TIMEOUT", token: "secret-test-token" },
));
assert.deepEqual(timeoutDiagnostic, { provider: "openclaw", errorCode: "OPENCLAW_TIMEOUT" });
assert.doesNotMatch(JSON.stringify(timeoutDiagnostic), /private request|provider response|secret-test-token/);
assert.deepEqual(
  sanitizedAgentChatFailure("unknown-provider", Object.assign(new Error("sensitive"), { code: "provider raw body" })),
  { provider: "unknown", errorCode: "AI_REQUEST_FAILED" },
);
assert.equal(OPENCLAW_CHAT_TIMEOUT_MS, 90_000);
assert.equal(AGENT_CHAT_ACTIVE_LEASE_MS, 120_000);
assert.ok(AGENT_CHAT_ACTIVE_LEASE_MS > OPENCLAW_CHAT_TIMEOUT_MS, "the processing lock must outlast the provider timeout");

console.info("PASS: global concise, natural, bilingual chat policy and sanitized provider failure diagnostics");
