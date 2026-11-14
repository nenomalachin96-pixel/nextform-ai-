---
name: OpenClaw local health evidence
description: Dated local Gateway observations and how to distinguish endpoint health from authenticated health and model status.
---

# Snapshot — 2026-11-14

This is a dated observation, not a live status source; revalidate it before relying on it.

- **PASS, local endpoint response:** `GET http://127.0.0.1:18789/health` returned HTTP 200 with JSON status `live`, without authentication. This proves the health endpoint answered locally, not that Gateway token authentication works.
- **NON VERIFICABILE, process listener ownership:** `ss -ltnp` showed no listener on port 18789, despite the successful loopback HTTP response. The current shell may not share the Gateway's network namespace; do not claim a process-level listener identity from this result.
- **PASS, API service health:** the local `/api/healthz` route returned HTTP 200 with JSON status `ok`.
- **PASS, application access boundary:** an unauthenticated request to `/api/openclaw/health` returned JSON `UNAUTHORIZED`; the route is behind `privateAccess`. The protected health handler did not run, so authenticated Gateway health through the app remains unverified.
- **NON VERIFICABILE, Gateway authentication and loaded model:** no real credential or session was used. The non-secret repository config declares loopback port 18789 and `openai/gpt-6-luna` as the expected default, but this does not prove the model is loaded at runtime. No model catalog request or completion was sent.
- **Route caution:** `/api-server/api/openclaw/health` returned HTML HTTP 200 and was a frontend fallback, not API or Gateway health.
- **Worker defaults:** code disables webhook delivery in development unless explicitly opted in and disables scheduled Outlook sync in development unless explicitly opted in. Runtime opt-in flag values were not inspected.
- No credentials or Secrets were read, used, displayed, copied, or changed; no provider calls, prompts, installs, service starts/restarts, data changes, or publication occurred. The web, API, and component-preview workflows were reported running; QA had finished. No workflow was restarted.

## Follow-up check — 2026-11-14

- Direct requests explicitly bypassing proxies confirmed `GET 127.0.0.1:18789/health` as HTTP 200 JSON, `GET 127.0.0.1:80/api/healthz` as HTTP 200 JSON, and anonymous `GET 127.0.0.1:80/api/openclaw/health` as HTTP 401.
- A presence-only Secrets check reported `OPENCLAW_GATEWAY_TOKEN` absent from development/shared Replit Secrets. The runner code generates a random in-memory token when its process environment has no configured token and passes the same token to the API and Gateway. The process environment value was not inspected, so the active token source was not established.
- The app health route is protected by `privateAccess`; without an authenticated app session it does not invoke the server-side Gateway health check. The runner's `SIGUSR1` diagnostic proceeds from a local `/v1/models` request to a chat-completion POST, so it was not invoked under the no-prompt constraint.
- The local config declares `loopback`, port 18789, and expected model `openai/gpt-6-luna`; no evidence established the model is loaded or listed by the live Gateway.
- `ss` did not show port 18789; only one `node` process was visible in the shell's network namespace, which matched the shell namespace. The direct local response still succeeded. The exact supervisor/namespace/port-forwarding cause is not proven; do not assert a specific explanation.
- No credentials were read or used, no model/catalog request was sent, and no service was started or restarted. Workflow status reported web/API/preview running and QA finished. Development worker opt-in values were not inspected; code defaults keep the webhook and scheduled Outlook workers off in development unless explicitly enabled.

## Server-side credential path — 2026-11-14

- The API development command runs the existing Reserved VM runner. Its code resolves `OPENCLAW_GATEWAY_TOKEN` from the runner environment or generates a random fallback in memory, then injects the same token into the API and Gateway child environments. The API provider reads that environment value for a Bearer request to `/health` in loopback mode.
- The presence-only Replit Secrets check reported `OPENCLAW_GATEWAY_TOKEN` absent from development/shared Secrets. This does not prove the active process lacks a token: the runner fallback is designed to provide one. No plain environment or process memory value was inspected.
- The only app health route is behind `privateAccess`, which requires an authenticated application session before it calls the Gateway health helper. The available check was anonymous and returned `UNAUTHORIZED`; no authenticated request was attempted because no session was available to this tool.
- The runner's `SIGUSR1` diagnostic requests `/v1/models` and then submits a completion. It is not safe for a no-prompt catalog check and was not triggered. No separate safe authenticated catalog route was found in the inspected code.
- The installed OpenClaw 2026.11.2 `/v1/models` handler authenticates before returning metadata, then reads model IDs from local runtime config and agent roster; its handler does not call a provider. This makes it suitable for a token-authenticated, local metadata-only check.
- The development environment inspection found neither `NEXTFORM_ENABLE_WEBHOOK_WORKER` nor `NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC` set. The API `dev` command sets `NODE_ENV=development`, under which both workers remain disabled by default.
- Therefore the code path shares a runtime token with the API; a token-sharing defect is not demonstrated. Runtime token acceptance, authenticated health, and loaded/catalog-listed model remain unverified. The local static config's `openai/gpt-6-luna` is only the expected model.

**Why:** A public loopback health response, an authenticated API health route, and a model catalog check prove different things and must not be conflated.

**How to apply:** Report each check separately. If the app route requires a real session/token and using it is not authorized, leave authenticated health and model state as not verified rather than treating HTTP 200 from another endpoint as proof.

## Runtime diagnostics and shared live-test authorization

The active API child can hold the runner's ephemeral Gateway token even when no persistent Gateway Secret exists. When explicitly authorized, use the existing non-generative helper from that server context; do not invent new credentials or equate a public health response with token acceptance.

**Why:** the runner and API may be observable in `/proc` even when earlier inspection sessions could not identify them. Prior inability to inspect is not evidence that token sharing is broken.

**How to apply:** keep credentials in memory only and report catalog aliases separately from provider-model readiness. The dated verification report is in `docs/openclaw-local-verification-2026-11-14.md`.

Operator-facing read-only status must not reuse a past one-shot inference result as evidence of current model readiness.

**Why:** restarts, provider configuration and remote access can change after a successful request; health and token acceptance remain separate evidence from inference. Both existing READY consents are consumed regardless of current connectivity.

**How to apply:** preserve these distinctions through the protected API and IT/ES interface. Offline runner fixtures may prove signal authorization and supervision without validating the installed runtime or remote model; keep that limitation explicit in reports.

The single READY authorization is shared across sessions and the existing task, not one call per context. Consult `docs/openclaw-ready-authorization.json` before any future attempt.

**Why:** a concurrent task may already have consumed the same permission. Unknown global consumption must block another paid call.

**How to apply:** the user subsequently supplied the task Agent's report of one failed attempt (`OPENCLAW_UNREACHABLE`). The shared READY authorization is now consumed, remote acceptance remains unknown, and no executor may reuse it. Do not interpret a new “continue”, restored connectivity or this session's zero attempts as fresh permission. See `docs/openclaw-ready-reconciliation-2026-11-14.md` for dated evidence and provenance limits; the report is not an independently observed provider log.

## Transport observability boundaries

Client-side attempt, HTTP headers and terminal outcomes do not establish internal Gateway receipt or provider execution. Keep unavailable phases explicitly `not_observable`; never infer provider start from a local POST or model readiness from a catalog. Never forward raw Gateway stdout/stderr into application logs.

**Why:** a timed-out request coincided with an unattributed main-thread stall, but available evidence could not locate the delay or establish remote acceptance.

**How to apply:** use only fixed-schema, bounded, content-free metadata with per-attempt random correlation. Missing rate-limited logs are not evidence of no execution. The implementation limits and isolated/mock verification are documented in `docs/openclaw-transport-observability.md`; they do not authorize another live test or prove the historical stall fixed.

Static configuration validation is a separate layer from listener, authentication and model readiness.

**Why:** a structurally safe loopback/token configuration can still have the chat endpoint disabled; conversely, an enabled endpoint cannot establish that lazy initialization or inference will succeed.

**How to apply:** keep preflight claims limited to static requirements, never reuse them as live-model evidence. The targeted correction and offline startup/preflight proof are documented in `docs/openclaw-chat-config-preflight.md`.

## Synthetic-runtime isolation prerequisites

Do not equate successful namespace creation with a usable filesystem/network sandbox.

**Why:** in the current environment distinct user/net/mount/PID namespaces were demonstrated, but the first private-mount prerequisite returned EPERM. No isolated runtime was started and no alternative privilege/mapping path was attempted after the denial.

**How to apply:** fail closed before starting OpenClaw or a fake provider until filesystem confinement and the complete network barrier are independently demonstrated. The dated evidence, reproducible prerequisite-only script and limits are in `docs/openclaw-synthetic-runtime-isolation-2026-11-14.md`; these are not results of a native completions test.

## Strict READY contract

An opt-in or one client HTTP request cannot guarantee one provider send through
the generic agent endpoint. Keep strict READY execution blocked unless the full
single-attempt contract is independently demonstrated; consent alone cannot
enable an unsupported capability.

**Why:** the installed runtime has agent and Responses-driver recovery despite
SDK retry being zero. Sixteen output tokens is a per-response limit including
reasoning, not an aggregate execution budget; propagated abort does not prove
remote cancellation. These findings do not establish historical send counts.

**How to apply:** preserve consumed consent records, distinguish local attempts
from unobserved provider sends, and never reinterpret old `retries:0` reports as
end-to-end guarantees. The guard rationale and offline evidence are documented
in `docs/openclaw-ready-contract.md`. Ordinary chat and read-only diagnostics
remain separate from this restricted diagnostic.
