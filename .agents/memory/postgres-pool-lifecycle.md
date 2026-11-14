---
name: PostgreSQL pool lifecycle
description: Why idle PostgreSQL client errors must not terminate the shared API process.
---

Handle idle-client `error` events on every shared PostgreSQL pool, logging only a sanitized SQLSTATE code. Bound connection establishment so a silent database socket cannot hang startup. Preserve normal query rejection behavior; do not replace this with a global uncaught-exception handler or pretend failed queries succeeded.

For full PostgreSQL restart tests, compare `pg_postmaster_start_time()` across the restart rather than relying only on backend PIDs, which the operating system can reuse.

**Why:** A production connection terminated by an administrator command emitted an unhandled pool error, killed the API process, and caused the deployment supervisor to stop all application artifacts despite a successful publish build. Separately, a TCP socket that accepted a connection but never completed PostgreSQL startup left API recovery waiting indefinitely without a connection timeout.

**How to apply:** Keep a pool-specific error listener installed before the pool is used and configure a finite connection timeout. Verify process survival with synthetic errors, fail-fast behavior with a silent TCP fixture, and real PostgreSQL disconnect/reconnect separately. For full restarts, assert the server start timestamp changes. Preserve query rejections and avoid logging connection details.
