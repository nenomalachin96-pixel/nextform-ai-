---
name: PostgreSQL pool lifecycle
description: Why idle PostgreSQL client errors must not terminate the shared API process.
---

Handle idle-client `error` events on every shared PostgreSQL pool, logging only a sanitized SQLSTATE code. Bound connection establishment so a silent database socket cannot hang startup. Preserve normal query rejection behavior; do not replace this with a global uncaught-exception handler or pretend failed queries succeeded.

Run database-dependent startup recovery under a finite deadline before loading modules that may open listeners or start workers. Keep the temporary-database controller outside the API child so it can cancel fixture queries, restart the same cluster, and clean up its own cluster even if the child exits unexpectedly.

For full PostgreSQL restart tests, compare `pg_postmaster_start_time()` across the restart rather than relying only on backend PIDs, which the operating system can reuse.

For startup recovery deadline evidence, run the real API entrypoint against an owned temporary PostgreSQL cluster and observe the actual Drizzle UPDATE waiting on a separately held table lock in `pg_stat_activity`. A helper-only `pg_sleep` test does not establish coverage of imports, recovery, and listener ordering together. Resolve fixture entrypoints relative to the test module, not the invocation working directory.

**Why:** Helper-only deadline coverage left the real recovery UPDATE unproven; workspace-filtered commands also change the working directory and can accidentally test a nonexistent entrypoint instead.

**How to apply:** Hold the lock only in the disposable database, observe the actual blocked UPDATE before asserting timeout, verify no listener, then release and run the same entrypoint successfully. Allow asynchronous logger output to flush before asserting startup log ordering.

**Why:** A production connection terminated by an administrator command emitted an unhandled pool error, killed the API process, and caused the deployment supervisor to stop all application artifacts despite a successful publish build. Separately, database startup/recovery must not leave the API waiting indefinitely or expose a listener before recovery finishes.

**How to apply:** Keep a pool-specific error listener installed before the pool is used and configure finite connection and startup-recovery deadlines. Verify process survival with synthetic errors, readiness 503 for a connected-but-stalled query, no listener after startup recovery times out, and real PostgreSQL disconnect/reconnect with a disposable cluster. For full restarts, assert the server start timestamp changes. Preserve query rejections and avoid logging connection details.
