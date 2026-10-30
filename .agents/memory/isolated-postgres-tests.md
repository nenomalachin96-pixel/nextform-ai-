---
name: Isolated PostgreSQL tests
description: Replit's temporary PostgreSQL test server needs an explicit writable Unix socket directory.
---

When running PostgreSQL in `/tmp` for isolated tests, create a socket directory inside the temporary cluster directory and pass it to `pg_ctl` with `-k`. The default `/run/postgresql` path may not exist in this environment.

Authenticated browser smoke tests that exercise persistence or uploads must use a disposable local PostgreSQL database and private temporary file storage. Never point the test browser or API at development/production data or shared object storage.

**Why:** A temporary server initialized successfully but failed to start because the default socket lock path was missing.

**Why:** Browser flows can create real records and files; a disposable database and storage root prevent test data from reaching user data or shared storage.

**How to apply:** For isolated database tests, start the temporary instance with both a free TCP port and `-k <temp-dir>/socket`, then stop and remove only that test cluster. For upload smoke tests, use a private temporary storage adapter enabled only in test mode and remove it with the database.
