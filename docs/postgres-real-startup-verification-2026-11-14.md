# Real PostgreSQL recovery startup and development reload

## Scope

Follow-up of the existing database block, not a duplicate Board task.
Starting local main: `0bc2755`, clean. Ancestor checks confirmed both
`2636848` (DB fixes) and `c56f349` (fail-closed READY guard).
No Board approval or merge was performed. The latest supplied Board state of
#119 is IMPLEMENTED / WAITING_FOR_APPROVAL. Its isolated artefact was not
available for a diff comparison here; local main evidence does not certify it.

## Real recovery test: PASS

Command from the workspace root:

    pnpm --filter @workspace/scripts exec tsx ../artifacts/api-server/tests/postgres-real-recovery-startup.integration.ts

The independent controller creates a private temporary PostgreSQL cluster with
a synthetic recovery table and no rows. It starts the real `src/index.ts`
entrypoint with a minimal environment and no inherited credentials.
An administrative transaction holds ACCESS EXCLUSIVE on the recovery table.
The observer requires the exact Drizzle UPDATE to be active, waiting on Lock,
with an actual blocking backend, before accepting the timeout scenario.

Final run:

- Exact recovery UPDATE observed blocked: PASS.
- Whole entrypoint exited with code 1 after **11,392 ms** (includes module loading).
- Explicit `DATABASE_RECOVERY_TIMEOUT` and sanitized startup failure: PASS.
- No HTTP listener during the blocked period; no listening log: PASS.
- API child and its pending query terminated: PASS.
- Same cluster, lock released: real entrypoint recovery completed and HTTP 200
  listener became reachable after **4,009 ms**.
- Controller removed its API child, its cluster and its private directory: PASS.

Fixture development first exposed a working-directory resolution error and an
asynchronous logger assertion race; both were corrected in test code. These
were not product recovery failures. No further DB behavior changes were needed.
Previous restart/settle and readiness-503 suites were not rerun.

## Pure startup evidence and reload: PASS

Added non-generative startup metadata only:

- Runner reports the block code imported from the same policy module used by
  the READY guard, plus worker/live opt-in booleans and PID. The guard returns
  that shared block code. It is not invoked by this metadata.
- API startup reports its imported recovery deadline, **10,000 ms**.

Before restart, `/proc` inspection limited to entry paths, cwd and selected
non-secret flag booleans showed the runner and its API child in
`/home/runner/workspace/artifacts/api-server`, development mode, Outlook/webhook/
live/catalog opt-in flags off. No environment dump or token was printed.

Only the managed API workflow was normally restarted, using its existing dev
command (build, then runner). Web was left running without an unnecessary restart.

Observed 2026-11-14 UTC:

- **23:44:24.841** runner PID **5651**, `runtime_safety_policy_loaded`,
  `OPENCLAW_LIVE_CONTRACT_UNSUPPORTED`, supported=false, live opt-in=false,
  scheduled Outlook=false, webhook worker=false.
- **23:44:25.076** API PID **5719**, recovery deadline 10,000 ms.
- **23:44:25.188** real development recovery completed.
- **23:44:25.208** both external development workers logged disabled.
- **23:44:25.212** API listening on 8080.
- `/proc` confirmed API PID 5719 has parent runner 5651; both use the main
  artifact directory and the freshly built API entrypoint.
- Workflow running, port 8080 open.
- Local web `/`: **200**; `/api/healthz`: **200**; `/api/readyz`: **200**;
  anonymous `/api/agents`: **401**.

This establishes loaded policy/deadline evidence, not model readiness.
No signal diagnostic, Gateway POST, completion, provider/Graph call or live flag
was enabled. Existing consumed consent records were not modified. #94 unchanged.

## Other focused checks: PASS

- Runner diagnostics: process startup metadata, repeated triggers, fake
  authenticated GET-only catalog, rejected authentication, shutdown, fake CLI
  crash/backoff, live contract blocked before HTTP.
- Reserved VM policy tests and persistent live-authorization fixture tests.
- API TypeScript check and API build.
- `git diff --check`.

No complete suite was repeated, no dependencies installed, no production
configuration changed, and nothing published. Tests use synthetic local
fixtures; they do not certify live provider behavior.
