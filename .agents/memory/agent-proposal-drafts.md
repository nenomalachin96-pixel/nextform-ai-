---
name: Agent proposal drafts
description: Persistence and access boundaries for editable CRM proposals in agent chats
---

Persist edits to an agent-generated CRM proposal in its existing assistant chat message. Change only the structured proposal values; keep the assistant's visible prose unchanged. Validate that the message is a completed assistant response for the authenticated user's selected lead and agent.

**Why:** Qualification proposals must remain editable after closing or reloading the chat, while CRM records must still be created only through a separate explicit confirmation.

**How to apply:** Keep pending proposal drafts in server-backed chat history rather than browser storage. When extending draft types, update the proposal validation allowlist and preserve user, agent, lead, and assistant-message ownership checks.
