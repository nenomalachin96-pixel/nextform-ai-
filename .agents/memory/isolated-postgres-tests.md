---
name: Isolated PostgreSQL tests
description: Replit's temporary PostgreSQL test server needs an explicit writable Unix socket directory.
---

When running PostgreSQL in `/tmp` for isolated tests, create a socket directory inside the temporary cluster directory and pass it to `pg_ctl` with `-k`. The default `/run/postgresql` path may not exist in this environment.

**Why:** A temporary server initialized successfully but failed to start because the default socket lock path was missing.

**How to apply:** For isolated database tests, start the temporary instance with both a free TCP port and `-k <temp-dir>/socket`, then stop and remove only that test cluster.
