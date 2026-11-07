---
name: Lead inbox response contracts
description: Compatibility rule for leads whose historical records have no message rows.
---

**Rule:** A lead detail response must allow `messageCount: 0`; an imported or legacy lead can exist without a message row.

**Why:** Response validation that required at least one message rejected otherwise readable legacy leads as invalid input.

**How to apply:** Keep the OpenAPI schema and generated response validators aligned with the API's zero-count behavior, and include a no-messages legacy fixture in lead-detail tests.
