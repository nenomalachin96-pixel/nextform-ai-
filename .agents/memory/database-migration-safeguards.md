---
name: Database migration safeguards
description: Safety gates for schema changes to data-bearing NEXTFORM databases.
---

For schema changes to a data-bearing NEXTFORM database, a failed or inconsistent private snapshot is a hard gate: do not apply DDL. For authorized schema work, retain a private consistent dump and verify its restore plus the exact migration on an isolated temporary PostgreSQL clone before applying the intended migration. Never substitute a schema-only dump or run the application/workers against the clone.

**Why:** the prompt-history schema rollout explicitly required a recoverable snapshot, counts from the same exported snapshot, a restored clone and exact DDL dry-run, and stopping before migration if the dump failed.

**How to apply:** use only the current development app's configured `DATABASE_URL` in memory; keep the dump outside the repository with restrictive directory/file permissions; do not inspect or log row contents, credentials, or secrets. Compare aggregate table counts, then apply only the reviewed SQL with lock and statement deadlines after the clone passes. If the snapshot command exits nonzero, stop before DDL and obtain a new decision before retrying. Do not inspect production to infer whether an external database is shared; state that boundary explicitly when it cannot be verified.

Preflight the installed `pg_dump` and `pg_restore` options separately rather than copying flags between them.

**Why:** their command-line options differ, and an unsupported flag can make a backup attempt fail before producing a snapshot.

**How to apply:** inspect only local `--help` output before a constrained dump attempt; use each binary's supported equivalent and never retry after a one-shot authorization is consumed.
