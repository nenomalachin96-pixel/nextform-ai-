---
name: Access verification
description: Distinguishing authentication checks from isolated handler tests
---
Direct-handler tests can exercise user-scoped reads/writes with fixture identities, but they do not verify the real browser sign-in/session flow. A separate unauthenticated request through the actual proxy must return 401; a signed-in UI check requires a real authenticated browser session.

**Why:** Clerk's `getAuth` validates a middleware-specific request brand, so naive mock identities fail before routes; branded test fixtures prove data isolation only, not actual authentication.

**How to apply:** Keep fixture identities confined to tests, never add a production auth bypass, and state signed-in UI verification limits plainly when a browser session is unavailable.
