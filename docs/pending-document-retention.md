# Pending document upload retention

This describes the current behavior; it does not change the 24-hour retention policy.

- A pending upload expires 24 hours after its database `created_at` time.
- Cleanup is automatic when the API starts, every five minutes while it runs, and before an authenticated request lists pending uploads.
- Cleanup targets only `nextform_documents` rows whose status is `pending` and whose creation time is older than the cutoff. Ready documents are not selected.
- The listing endpoint returns only the authenticated owner's pending uploads and does not return private storage paths. Expiry cleanup runs across owners but acts only on expired pending rows and their own private objects.
- For each expired pending row, the service deletes its private object and then deletes its database row in one transaction. If storage deletion fails, the transaction rolls back, the row remains pending, and a later cleanup pass can retry.
- Object storage and PostgreSQL cannot share one atomic transaction. If the object is deleted but the database delete or commit then fails, the pending row can remain without a usable file until a later cleanup pass.
- When both deletions succeed, the application has no recovery path for that upload. The file and pending metadata are permanently removed from the application; external storage backup or version-retention behavior is not assumed.

Changing the retention period or adding recovery for expired uploads requires a separate retention decision before changing this behavior.
