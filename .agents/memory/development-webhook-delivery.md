---
name: Development webhook delivery
description: Safe startup behavior for the API workflow when queued outbound webhooks may exist.
---

Development and test API processes must not perform outbound background work by default. Development webhook delivery requires `NEXTFORM_ENABLE_WEBHOOK_WORKER=1`; scheduled Outlook sync is also off by default in development and requires its separate `NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC=1` opt-in. Production behavior remains unchanged.

**Why:** Restarting the development API must not unexpectedly contact third-party endpoints while validating unrelated features or when the state of queued deliveries/accounts is unknown.

**How to apply:** Before starting the API workflow for local QA, keep webhook delivery and scheduled Outlook sync disabled unless the user explicitly requests the corresponding live operation. Use isolated test data and mocked destinations for tests.
