# Pending document upload retention

## Safe default

Automatic or age-triggered deletion of pending uploads is **off by default**. It is enabled only when the API process is explicitly configured with:

```text
NEXTFORM_PENDING_DOCUMENT_CLEANUP_ENABLED=true
```

This is a runtime configuration choice; it was not enabled in development or production as part of this change. The API must be restarted after an operator changes this setting. No configuration or Secrets were changed.

When disabled, startup, the periodic worker, opening the pending-upload list, and retrying an old upload do not delete it because of age. The authenticated owner can still see and retry old pending uploads, or use the existing confirmed manual delete action. Invalid old uploads remain available for manual review/deletion rather than being silently removed during a retry.

## Retention decision still required

The existing implementation threshold remains 24 hours (`PENDING_DOCUMENT_RETENTION_MS`) but is **not a policy decision**. An explicit retention-duration decision is still required before enabling automatic cleanup. No new duration has been selected.

## Behavior when explicitly enabled

- A pending upload is considered expired 24 hours after its database `created_at` time.
- Cleanup runs once at API startup, every five minutes while the API process is running, before an authenticated request lists pending uploads, and when finalizing an expired pending upload.
- Cleanup targets only rows in `documentAttachments` with status `pending` and a creation time older than the cutoff. It deletes each row's private object and then that pending metadata row. Ready documents and linked CRM entities are not selected.
- The pending-list endpoint remains scoped to the authenticated owner and does not return private storage paths. It lists any pending row left after cleanup, including one whose cleanup failed, so the owner can see it. The scheduled cleanup scans expired pending rows across accounts and acts only on each row and its associated private object.
- If a storage/database operation fails, cleanup records a sanitized retry-deferred warning and keeps/retries the pending row. Object storage and PostgreSQL cannot share one atomic transaction, so a failure after object deletion but before database commit may leave a pending row without a usable file until a later pass.
- Successful cleanup is permanent in the application; there is no trash or restore path for expired uploads. External storage backup/versioning is not assumed.
