---
name: Isolated PostgreSQL tests
description: Replit's temporary PostgreSQL test server needs an explicit writable Unix socket directory.
---

Automated authenticated browser smoke tests must use a disposable PostgreSQL database and private temporary file storage; never point them at development/production data or shared object storage. For manual QA inside the app, each test session gets a server-generated synthetic tenant ID; scope tokens are generated server-side, only their hash is stored in PostgreSQL, and the browser holds the token only in session storage. Test uploads use a private per-session object prefix. Cleanup must use an explicit table allowlist, wait for scoped requests to drain, and never accept a client-supplied tenant ID. Before cleanup, verify the tenant ID still matches its session and each stored object path still belongs to that session's test prefix; fail closed on mismatch.

Browser smoke assertions about dialog geometry must wait for entrance transitions to settle; otherwise temporary transform/scale values can produce false viewport-overflow failures.

Foreground shell timeouts can terminate a long smoke harness before its `finally` cleanup runs. After a timeout, check whether test processes remain and remove only that run's uniquely named temporary root; use a focused test mode when the full suite approaches the command limit.

**Why:** Browser QA can create files as well as records. A disposable test process prevents automated runs from touching user data, while a distinct server-owned tenant and object prefix isolate manual QA sessions in the app. A corrupted tenant or document path must not let cleanup cross into a real account or its private files. A killed shell harness may also skip its own cleanup.

**How to apply:** For local PostgreSQL tests, create a writable socket directory inside the temporary cluster and pass it with `pg_ctl -k <temp-dir>/socket`; the default `/run/postgresql` may not exist here. Keep cluster startup, schema setup, test execution, and cleanup in the same foreground shell command; a server started in a completed shell command may not remain available. Stop and remove only that cluster and its temporary storage. If a foreground run times out, confirm no test process still uses its unique temp root before deleting that root. For in-app test sessions, validate owner and scope on every protected request, enforce the session-to-tenant and session-to-object-prefix invariants, use an allowlisted cleanup, and retain a retryable tombstone if any deletion fails. For animated dialogs, wait for the transition to complete before measuring the final bounding box.

Offline authenticated UI tests must isolate passive asset requests as well as backend provider traffic.

**Why:** an existing Google Fonts CSS import attempted external browser requests even though all backend Gateway traffic was mocked; the strict browser allowlist caught and blocked them.

**How to apply:** keep the zero-external assertion strict, use a fixture-only transform for decorative remote assets, and leave production resources unchanged. Use the app's actual temporary-account login and protected controller rather than replacing status responses in the browser.
