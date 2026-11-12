---
name: OAuth callback identity
description: Preserve the initiating capability when multiple UI integrations share one OAuth provider.
---

Bind OAuth state to the logical provider selected in the UI, not only to the underlying identity provider. For example, Microsoft Graph can be started from Email or Calendar, and the callback must return to the capability that initiated the flow.

Keep capability status separate when Email and Calendar share a Microsoft token. Derive each capability from its own granted scope and a read-only Graph permission probe; Calendar event creation must remain a separate, explicitly confirmed action.

Request only the scopes needed by the selected capability: Email needs `Mail.Read` but not Calendar write access, while Calendar scopes belong to the Calendar flow.

For Microsoft OAuth launched from Replit Preview, use an authenticated server authorization endpoint that redirects directly to Microsoft. Start it with an ordinary user-clicked anchor targeting a new tab (`target="_blank"`), not `window.open` or `target="_top"`. Keep the original Preview page open and return the authorization tab to `/connections` with the initiating capability and sanitized result.

An anchor cannot reliably detect whether a browser blocked the new tab. Keep the link retryable, prevent only rapid duplicate clicks, and show neutral bilingual guidance rather than a timed navigation error. A Preview sandbox must permit popups and let them escape sandbox restrictions for Microsoft to load as a top-level page; verify this in the actual Preview environment when possible.

**Why:** OAuth providers do not necessarily echo application-specific query parameters on the callback. Without a trusted binding, a shared provider can complete successfully but return the user to the wrong integration screen.

**Why:** `target="_top"` can be rejected by the embedded Preview sandbox before the server endpoint is reached, while an eight-second timeout can then falsely report failure. A new-tab link needs no scripted popup and provides a retry path without claiming success or failure prematurely.

**How to apply:** Include the logical provider identifier in the server-validated, one-time state (while storing only its hash), verify it matches the underlying provider and user at callback, and use it to choose the return route. Keep state expiry, replay protection, and session ownership checks. For shared tokens, do not let one capability's permission failure overwrite another's status; verify exact scopes server-side before using either capability. In Replit Preview, use a direct anchor to the authenticated server authorization endpoint with `target="_blank"` and `rel="noopener noreferrer"`; test both popup-blocked guidance and allowed new-tab behavior, and do not report an actual Preview verification from a local sandbox fixture.
