---
name: Agent proposal drafts
description: Persistence and access boundaries for editable CRM proposals in agent chats
---

Persist edits to an agent-generated CRM proposal in its existing assistant chat message. Change only the structured proposal values; keep the assistant's visible prose unchanged. Validate that the message is a completed assistant response for the authenticated user's selected lead and agent.

**Why:** Qualification proposals must remain editable after closing or reloading the chat, while CRM records must still be created only through a separate explicit confirmation.

**How to apply:** Treat server-backed chat history as authoritative. For edits not yet accepted by the server, a browser recovery journal may supplement it only when scoped to the authenticated owner, agent, lead, and assistant message; clear it on account changes and after confirmed synchronization. Use an atomic expected-version comparison so an old draft cannot overwrite newer server content, and preserve both versions on conflict. When extending draft types, update the proposal validation allowlist and preserve ownership checks.

**Why:** The journal protects work during a save outage, but must never become a cross-account cache or silently replace a newer server edit.
