---
name: Tenant-scoped foreign keys
description: PostgreSQL constraint requirement for user-scoped child records
---
When a child table references a tenant-owned record by both user ID and record ID, the referenced table must declare that exact column pair as a primary key or unique constraint; uniqueness of the record ID alone is not sufficient for the composite reference.

**Why:** PostgreSQL rejected the initial webhook-delivery schema because its composite foreign key targeted a column pair without a matching unique constraint.

**How to apply:** Define the matching composite key on the parent table before adding tenant-scoped foreign keys and syncing the schema.

Schema sync failures may leave earlier additive DDL applied; a nonzero exit does not prove rollback. Inspect the live development schema before retrying or forcing a sync, especially when a composite key has dependent foreign keys.

**Why:** A development sync created the new inbox tables and indexes, then failed while attempting to drop a composite key still referenced by another table.

**How to apply:** Check actual tables, indexes, and foreign keys after a failed sync. Do not use a force operation to bypass dependent-key errors.
