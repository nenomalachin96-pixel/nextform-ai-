---
name: Instagram webhook authorization
description: Meta Instagram webhook account ownership and permission checks.
---

Use the linked Instagram business account ID from Meta's page-to-Instagram mapping as the webhook account key. Store only scopes that Meta reports as granted; requested OAuth scopes are not proof of approval.

**Why:** A Facebook user ID does not match Instagram webhook entry IDs, and an OAuth request can be accepted without all requested permissions being granted.

**How to apply:** When changing Instagram OAuth or inbound delivery, verify actual permissions through Meta and require exact account-ID ownership before creating any tenant-scoped preview.
