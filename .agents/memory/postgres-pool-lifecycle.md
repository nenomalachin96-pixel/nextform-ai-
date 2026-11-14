---
name: PostgreSQL pool lifecycle
description: Why idle PostgreSQL client errors must not terminate the shared API process.
---

Handle idle-client `error` events on every shared PostgreSQL pool, logging only a sanitized SQLSTATE code. Preserve normal query rejection behavior; do not replace this with a global uncaught-exception handler or pretend failed queries succeeded.

**Why:** A production connection terminated by an administrator command emitted an unhandled pool error, killed the API process, and caused the deployment supervisor to stop all application artifacts despite a successful publish build. The origin of the database termination was not established.

**How to apply:** Keep a pool-specific error listener installed before the pool is used. Verify process survival with synthetic errors; separately distinguish this from a real database disconnect/reconnect test and from production availability after publishing.
