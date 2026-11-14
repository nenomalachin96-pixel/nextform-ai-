# READY diagnostic: unsupported single-provider-request contract

## Scope and decision

The installed OpenClaw version is **2026.11.2**. Inspection of its documented
OpenAI-compatible HTTP entry point and installed handler did not establish a
native, app-usable way to disable **all** agent and Responses-driver recovery.
This is not a claim that no such capability could exist in any other runtime.
No runtime import, handler probe, model request, or new metadata request was
used to reach this decision.

The live READY helper therefore fails closed with
`OPENCLAW_LIVE_CONTRACT_UNSUPPORTED`, even when explicit authorization or
`OPENCLAW_ALLOW_LIVE_MODEL_CHECK=1` is supplied. It returns `blocked`,
`attempted:false` and `clientHttpAttempts:0`. It does not read the credential,
claim a ledger, start a transport diagnostic, or dispatch HTTP. Its old private
generative sender was removed, rather than left behind a bypassable opt-in.
The ordinary application chat and read-only diagnostics are unchanged.
Repeated triggers are reported as `check_already_handled`, not as a claim that
the blocked diagnostic consumed an authorization.

The intended prompt remains exactly **Reply with exactly the word READY**,
without punctuation, in the existing authorization primitive. Its required
per-response limit remains 16. Neither that primitive nor the runtime model,
timeout, configuration, credentials, consent records, or dependencies changed.

## Static evidence and limits

- `openai-http-D86oHMKW.mjs`: request max tokens becomes `streamParams.maxTokens`;
  the handler delegates execution to the agent.
- `openai-compatible-input-limits-CjnfEBy0.mjs`:
  `runOpenAiCompatibleAgentCommand` forwards that parameter and abort signal
  into `agentCommandFromGatewayIngress`; it supplies no strict single-attempt
  contract.
- `attempt-execution.runtime-49d6wjFv.mjs`, `extra-params-DoxKB01o.mjs` and the
  Responses driver carry max tokens toward `max_output_tokens`. This is a
  **per-response output limit**, including reasoning, not an aggregate limit
  for an agent execution or its input tokens. Truncating returned text is not a
  generative budget.
- SDK retry is explicitly zero in the provider client and request options.
  Nevertheless `embedded-agent-BJe8xfTT.mjs` has agent recovery paths and
  `openai-responses-shared-iWBHb0Sq.mjs` has Responses recovery/re-send paths.
  No assertion is made that any particular path occurred historically.
- `watchClientDisconnect` propagates abort toward the agent and SDK.
  Requesting local cancellation does not establish remote cancellation or
  prevent work already accepted remotely from continuing.

## Reporting and historical evidence

The new guard reports client HTTP attempts separately from provider request
count (`null`, not observable), requested per-response output separately from
total-execution budget (`null`, not guaranteed), and abort requested separately
from unobserved remote outcome. It makes no inference-readiness claim.

**Interpretive note for existing reports:** old `requestPolicy.retries:0` meant
no retry loop in the client helper, not an enforced single provider send. Old
`maxOutputTokens:16` described the requested per-response limit, not an
aggregate execution budget. No historical report or authorization ledger was
rewritten to assert stronger guarantees.

Both historical consents remain consumed and non-reusable. Their historical
provider send counts, accepted work, token usage and cost are not established
by this change. Nothing here creates a new consent or permits a new attempt.

## Offline regression coverage

- Policy: no authorization rejects; explicit opt-in, concurrent/repeated calls,
  caller-supplied capability assertions and credential/ledger getters cannot
  bypass the contract gate. Neither injected nor global fetch is called.
- Actual runner subprocess, with a fake CLI/API and an ephemeral loopback
  fixture: live opt-in plus repeated `SIGUSR2` yields a blocked report and
  **zero HTTP requests**; a fresh runner process stays blocked.
- Existing authenticated GET-only catalog diagnostics, shutdown and fake CLI
  crash/backoff behavior remain covered separately.
- The unchanged atomic ledger primitive is tested directly with temporary
  files/processes: exclusive claim, consumption before fixture work, uncertain
  result, restart, stale lock, and storage failure. These simulate outcomes;
  they do not dispatch inference. Both historical consent files and the saved
  second result are checked byte-for-byte unchanged.

All test credentials are fictitious; no installed Gateway/provider is run by
these fixtures. Passing mocks does not certify live inference.

## Verification outcome on main

- Offline OpenClaw checks passed: policy/preflight, subprocess signal/contract
  gate and fake crash/backoff, atomic consent storage, transport diagnostics,
  application adapter, health-status semantics and rendered IT/ES status.
- Workspace typecheck passed. All workspace builds passed with explicit local
  `PORT`/`BASE_PATH`. An initial sanitized-environment invocation lacked the
  fixture database URL (no database connection was attempted); the remaining
  adapter tests passed with a fictitious loopback URL. The first build lacked
  `PORT`; it passed after that non-secret build prerequisite was supplied.
- Existing build warning: the main frontend chunk exceeds 500 kB. No frontend
  product code or bundling configuration changed in this correction.
- Development API/web workflows were observed running. Only non-secret worker
  flags were inspected: API in development, Outlook/webhook opt-ins false,
  live-model opt-in false. No worker or live diagnostic was triggered.
- Existing services were deliberately not restarted: starting the real Gateway
  is outside the offline fixtures, and no new runtime/provider activity is
  authorized here. The new runner code is on disk for its next normal start;
  the existing runner remains protected by disabled opt-in and consumed
  historical ledgers, not claimed to have hot-loaded the new guard.
- No publishing, metadata lookup, inference, real credentials, personal stores,
  real records or historical consent changes were used for this correction.
