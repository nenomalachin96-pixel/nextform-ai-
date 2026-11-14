---
name: OpenAI live test isolation
description: Safe boundaries for tests that exercise the real OpenAI provider.
---

Keep real provider checks separate from the ordinary browser suite. Run them only when explicitly requested and configured, through an authenticated local API endpoint with a low token limit and a disposable PostgreSQL database. Do not write CRM records or expose the key.

An OpenClaw model-availability check is a separate, one-shot live operation, not a configuration check or mock test. Require explicit authorization for that request, use only a fixed neutral prompt with a small output limit, and include no CRM data, tools, or actions. Report its live result separately from offline evidence.

**Why:** routine CI runs can otherwise create billable provider requests or touch user data when secrets are present.

**How to apply:** the standard quick-actions smoke remains offline; use the dedicated opt-in live test for one controlled connection request and report a missing key as NOT RUN, not PASS. For OpenClaw, never treat local catalog, configuration, or mocked inference results as proof of live model availability.
