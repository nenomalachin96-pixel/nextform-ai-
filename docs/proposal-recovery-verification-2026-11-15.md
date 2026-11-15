# Agent proposal recovery verification — 2026-11-15

## Scope

This records the main-branch implementation for accepted task #105 only. It does not mark #103 (rejected proposal badge refresh) or #102 (restore a rejected lead proposal) complete, and the Task Board was not changed.

## Implementation

- The browser keeps only unsynchronized proposal edits in a local recovery journal scoped to the authenticated owner, agent, lead, and assistant message. It distinguishes local/saving/error/conflict from saved state, clears drafts on logout/account change, and does not resurrect a draft after confirmed synchronization.
- The API update requires the exact expected server content and applies an atomic compare-and-set. A stale draft receives `409 CHAT_PROPOSAL_CONFLICT`; if a previous response was lost but the requested content is already on the server, the API reconciles it as success without writing again.
- Conflict resolution requires an explicit choice between the current server version and a retained local version. Existing CRM mutations remain behind their separate user confirmation.

## Evidence

- Main commit: `f8d9a629d9f9800a8136d7655bfa09c18bb6cdc8` (`Implement agent chat proposal updates and refactor approval flow component`).
- Focused authenticated browser test, using a disposable PostgreSQL database, temporary storage, a local isolated API/Vite stack, and no model/provider calls: PASS. It covered persistent save failure, refresh during the failure, close/reopen, recovery and successful synchronization; simultaneous updates (`200`/`409`); lost-response reconciliation; newer-server conflict with both versions retained and explicit resolution; delayed response while typing; Spanish storage-unavailable warning; logout/account switch; and rejection of access from the second synthetic account. The run asserted zero CRM creation and zero generation requests.
- Test harness cleanup: PASS — the test-owned API/Vite processes and temporary PostgreSQL cluster were stopped, and the bounded temporary root was removed. No application database/storage was used.
- Recovery journal unit test: PASS (`tests/proposal-recovery.test.ts`).
- Workspace QA workflow after the commit: typecheck PASS, build PASS, and `test:e2e:quick-actions` PASS. The test log explicitly states the live OpenAI check was not run.
- Frontend build and script typecheck also passed locally. Existing Vite sourcemap and mixed static/dynamic import warnings remain non-blocking.
- After the code was loaded, development workflows were restarted. Frontend `/` returned HTTP 200; API `/api/healthz` and `/api/readyz` returned 200; anonymous `/api/agents` returned 401. API startup logged the runtime safety policy with live model check, scheduled Outlook sync, and webhook worker disabled. No credentials or secret values were read.

## Limits

The authenticated browser proof used synthetic accounts and isolated services; it did not alter or inspect real user records. No live provider/model behavior was exercised. Main web, API, and mockup preview workflows are running. No production publish occurred.

## Follow-on proposal status tasks #102 and #103

- A rejected proposal now has a visible, bilingual **Ripristina proposta / Restablecer propuesta** action. It flips only that proposal's `dismissed` value in the existing assistant message through the same authenticated compare-and-set path; the sibling proposal content remains unchanged. It performs no CRM mutation.
- The authenticated browser flow rejected and restored both the opportunity and activity proposals, independently, in Italian and Spanish, with a refresh/reopen after rejection and after restore. It checked the rejected/pending badges and available actions while the sibling remained pending.
- The opportunity restore was also forced to fail with a simulated 503; the server stayed rejected, the pending local choice survived refresh, and retry synchronized it. A second synthetic account's GET and proposal PATCH were both denied; the owner's message was unchanged.
- The test compared the sibling proposal JSON and assistant prose before/after rejection, proving only the chosen proposal block changed. It asserted the exact Italian and Spanish restore labels.
- The browser assertions observed zero CRM mutation requests and zero generation requests. The same isolated PostgreSQL/browser harness cleaned up successfully.
- Final checks for these changes: frontend, API, and scripts typechecks PASS; proposal recovery unit test PASS; frontend build PASS; focused authenticated browser run PASS. No unrelated full suite was repeated for this follow-on change. Existing non-blocking Vite sourcemap and mixed static/dynamic import warnings remain.
- Task Board statuses were not edited. The test harness and development workflow made no external provider, Graph, Meta, or webhook calls. The separate deployment log nevertheless contains scheduled Outlook email-sync completion entries during this period; that pre-existing production worker was not invoked or changed by this work, so production-wide Outlook activity is not certified as off.
