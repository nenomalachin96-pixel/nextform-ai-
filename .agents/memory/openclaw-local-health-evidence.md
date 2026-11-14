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

**Why:** A public loopback health response, an authenticated API health route, and a model catalog check prove different things and must not be conflated.

**How to apply:** Report each check separately. If the app route requires a real session/token and using it is not authorized, leave authenticated health and model state as not verified rather than treating HTTP 200 from another endpoint as proof.
