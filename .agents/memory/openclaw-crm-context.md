---
name: OpenClaw CRM context parity
description: Keep OpenClaw and OpenAI agent chat prompts aligned on authorized CRM context.
---

OpenAI and OpenClaw chat paths should use the same composed commercial context after records have been resolved under the authenticated user's scope. Include only linked opportunity, client, lead, and activity references that the user and selected agent may access. Keep CRM content framed as untrusted reference data, preserve the agent's explicit action allowlist, and never pass a full source email when the bounded lead excerpt is sufficient.

**Why:** Provider-specific prompt assembly drifted and left OpenClaw without CRM context that the existing OpenAI path already prepared, making linked-agent work incomplete.

**How to apply:** Compose context once from the route's already-authorized records and feed it to either provider. Mock OpenClaw at the HTTP boundary and assert linked context is present, foreign IDs are rejected before provider invocation, unlinked chats receive no unrelated CRM data, and agent permissions remain unchanged.
