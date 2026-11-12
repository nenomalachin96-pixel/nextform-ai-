---
name: WhatsApp inbound readiness
description: Readiness gates for enabling WhatsApp Cloud inbound message handling safely.
---

Keep WhatsApp OAuth in configuration-only status until a public Meta webhook verifies signatures over the exact raw request bytes, deduplicates event IDs, and maps each authorized WhatsApp Business account and phone number to its owning tenant.

**Why:** Meta OAuth `/me` identifies the authorizing Meta account, not the WhatsApp Business account or phone-number asset. Treating OAuth success as inbound readiness can misroute a message across tenants. Meta documents `whatsapp_business_messaging` as required for inbound message webhooks, while that same permission also enables outbound messaging; the application must keep its outbound send action unavailable unless a separate approved feature adds explicit manual confirmation.

**How to apply:** Keep the Integration Hub honest about missing webhook, verification-token, asset-mapping, and applicable Meta approval prerequisites. Before enabling ingestion, test signed raw-body verification, replay/deduplication, tenant isolation, pause/revocation, and manual Inbox preview behavior with mocked callbacks and a disposable database. Do not make live provider requests when Meta credentials, eligible assets, public callback, or approvals are absent.
