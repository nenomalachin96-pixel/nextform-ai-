---
name: Access verification
description: Distinguishing authentication checks from isolated handler tests
---
Fixture identities and disposable test accounts can verify user-scoped API behavior, but they do not verify a real user's browser session or records. The preview screenshot browser has no app session; a protected-page screenshot therefore shows the sign-in screen. A direct unauthenticated request through the actual proxy should return 401, while reading a user's record requires an authorized browser session.

**Why:** NEXTFORM uses private cookie sessions, and the preview browser is not signed in as the user. Isolated tests prove API behavior on temporary records, not the failure state of a specific real record.

**How to apply:** Keep fixture identities and accounts confined to disposable tests, never add a production auth bypass, and state signed-in UI verification limits plainly when an authorized session is unavailable.
