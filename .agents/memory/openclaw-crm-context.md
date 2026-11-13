---
name: OpenClaw CRM context parity
description: Keep OpenClaw and OpenAI agent chat prompts aligned on authorized CRM context.
---

OpenAI and OpenClaw chat paths should use the same composed commercial context after records have been resolved under the authenticated user's scope. Include only linked opportunity, client, lead, and activity references that the user and selected agent may access. Keep CRM content framed as untrusted reference data, preserve the agent's explicit action allowlist, and never pass a full source email when the bounded lead excerpt is sufficient.

**Why:** Provider-specific prompt assembly drifted and left OpenClaw without CRM context that the existing OpenAI path already prepared, making linked-agent work incomplete.

**How to apply:** Compose context once from the route's already-authorized records and feed it to either provider. Mock OpenClaw at the HTTP boundary and assert linked context is present, foreign IDs are rejected before provider invocation, unlinked chats receive no unrelated CRM data, and agent permissions remain unchanged.

The chat UI must not force users back to OpenAI merely because an opportunity is linked. For OpenClaw, require the linked record to load and the Gateway health check to pass; the backend remains responsible for resolving the authorized CRM context.

**Why:** The backend path supported scoped CRM context, but a frontend readiness guard still disabled sending from linked opportunity chats.

**How to apply:** Keep the provider selector and send action usable for a linked opportunity when OpenClaw is reachable, then verify the authenticated browser path against an isolated provider mock; foreign references must be rejected before the mock is invoked.
