---
name: OpenAI live test isolation
description: Safe boundaries for tests that exercise the real OpenAI provider.
---

Keep real provider checks separate from the ordinary browser suite. Run them only when explicitly requested and configured, through an authenticated local API endpoint with a low token limit and a disposable PostgreSQL database. Do not write CRM records or expose the key.

An OpenClaw model-availability check is a separate, one-shot live operation, not a configuration check or mock test. Require explicit authorization for that request, use only a fixed neutral prompt with a small output limit, and include no CRM data, tools, or actions. Report its live result separately from offline evidence.

**Why:** routine CI runs can otherwise create billable provider requests or touch user data when secrets are present.

**How to apply:** the standard quick-actions smoke remains offline; use the dedicated opt-in live test for one controlled connection request and report a missing key as NOT RUN, not PASS. For OpenClaw, never treat local catalog, configuration, or mocked inference results as proof of live model availability.

For the shared READY approval, an environment opt-in or process-local consumed flag is insufficient. Every live-check entry point must durably claim the existing shared authorization before sending. Unknown consumption, interrupted operations and stale locks must fail closed; never reset them automatically or infer permission from a new “continue”.

**Why:** the same approval can be visible to multiple processes or sessions, and a timeout cannot establish whether the provider already processed the request.

**How to apply:** retain the exact authorized prompt and token cap; use atomic exclusive claim and durable pre-send consumption, with no retries/fallback. The guard's offline verification and filesystem-sharing limitation are recorded in `docs/openclaw-ready-guard-verification.md`. No real READY result is established by those mock tests.

A later, separately authorized single call must use its own consent identity and ledger, leaving previously consumed approvals intact. Timeout consumes that new consent even if no HTTP response or usage arrives.

**Why:** renewed approval does not invalidate the audit of earlier attempts, and client abort does not prove that the remote operation was never accepted.

**How to apply:** consult the corresponding persisted result before any execution and never retry a consumed/uncertain call. The separate approval and observed timeout are documented in `docs/openclaw-ready-consent-2-20261114-report.md`; later status requests are not additional approval.
