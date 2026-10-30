import assert from "node:assert/strict";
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

console.info("PASS: global concise, natural, bilingual, confirmation-safe agent chat policy");
