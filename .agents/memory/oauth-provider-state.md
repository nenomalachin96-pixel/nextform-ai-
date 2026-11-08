---
name: OAuth callback identity
description: Preserve the initiating capability when multiple UI integrations share one OAuth provider.
---

Bind OAuth state to the logical provider selected in the UI, not only to the underlying identity provider. For example, Microsoft Graph can be started from Email or Calendar, and the callback must return to the capability that initiated the flow.

Keep capability status separate when Email and Calendar share a Microsoft token. Derive each capability from its own granted scope and a read-only Graph permission probe; Calendar event creation must remain a separate, explicitly confirmed action.

For Microsoft OAuth launched from Replit Preview, use an authenticated top-level navigation endpoint that redirects directly to Microsoft. Do not fetch an authorization URL and navigate only the embedded Preview frame. Validate the configured callback against the current app host, then return to `/connections` with the initiating capability and sanitized result.

**Why:** OAuth providers do not necessarily echo application-specific query parameters on the callback. Without a trusted binding, a shared provider can complete successfully but return the user to the wrong integration screen.

**Why:** Microsoft rejects authorization opened inside Replit Preview's embedded frame; a top-level link avoids popup blockers and lets the session cookie reach the callback.

**How to apply:** Include the logical provider identifier in the server-validated, one-time state (while storing only its hash), verify it matches the underlying provider and user at callback, and use it to choose the return route. Keep state expiry, replay protection, and session ownership checks. For shared tokens, do not let one capability's permission failure overwrite another's status; verify exact scopes server-side before using either capability. In Replit Preview, link to the server authorization endpoint with `target="_top"` so it can perform the provider redirect.
