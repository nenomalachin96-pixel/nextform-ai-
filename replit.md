# NEXTFORM AI

Workspace operativo per consulenza IA: prompt, agenti testuali, opportunità, clienti, progetti e bozze.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL`, `SESSION_SECRET` (local password auth; there is no Clerk), `PORT`, `BASE_PATH`. Every variable the code reads is documented in `.env.example`.
- Document storage is S3-compatible (`PRIVATE_OBJECT_DIR` + `S3_*`); the Replit object-storage sidecar is no longer used.
- Webhook delivery and the scheduled Outlook sync run only in production unless `NEXTFORM_ENABLE_WEBHOOK_WORKER=1` / `NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC=1`; the UI says when they are off.
- Optional secret: `OPENAI_API_KEY` — only the API server reads it. Without it real OpenAI calls are disabled; an explicitly opted-in `AI_PROVIDER=mock` works only in development and is visibly labeled as simulated. Never accept keys in a browser form. API usage may incur charges; no automatic setup or subscription purchase.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/nextform-ai/src/`: Italian/Spanish interface and theme
- `artifacts/api-server/src/routes/`: authenticated API, server-only OpenAI adapter
- `lib/api-spec/openapi.yaml`: API contract (run codegen after edits)
- `lib/db/src/schema/workspace.ts` and `agent-chats.ts`: user-scoped workspace data and persistent agent conversations
- `artifacts/api-server/tests/workspace.test.ts`: direct-handler access/data checks and mocked provider chat tests; run `pnpm --filter @workspace/scripts exec tsx ../artifacts/api-server/tests/workspace.test.ts`.

## Architecture decisions

- No demonstration companies or seeded lead data; opportunity records require a source.
- Backups omit credentials and restore by validated merge. They can contain confidential business data; handle downloaded JSON carefully.
- A tool-type agent stores a specification only; no tools or external actions execute.

## Product

- Prompt preparation, editing, versions, copy and optional real OpenAI test.
- Textual agents with instructions, text context, limits and persistent per-agent OpenAI chat. Tool-type agents remain non-executable descriptions.
- Opportunity CSV import and deduplication; clients and projects with due dates; editable message and offer drafts without automated sending.
- Authenticated server-side persistence and per-user access isolation; actual AI token counts without invented costs.

## User preferences

- This is a private working application, not a public showcase. Do not publish it without a fresh explicit request.
- Interface in Italian and Spanish; typography-only NEXTFORM AI brand, no official logo invented.

## Gotchas

- Test-only fixture identities are not proof of live sign-in; check the actual sign-in flow with a real signed-in session when possible. A signed-out screenshot cannot verify private pages.
- The proxy routes `/api` separately from the frontend root. The backend must run before the frontend can fetch user data.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- Internal MVP acceptance checklist and evidence: `docs/nextform-mvp-acceptance.md`

## Mandato operativo persistente — NEXTFORM-CODEX-20261112

- NEXTFORM AI is the private operational software owned and managed exclusively by the user, not a public website. The central product goal is genuinely usable AI agents with chat, memory, and explicitly authorized tools; CRM, clients, opportunities, activities, projects, documents, and prompts supply their context.
- The target acquisition path is real-company research from authorized public sources, analysis that separates sourced facts from hypotheses, a reviewable proposal, and user-controlled agent creation and testing. Never invent leads, sources, or usage; report unavailable usage as unknown.
- Keep the entire interface in Italian and Spanish with the user's language preference persisted. Preserve user-authored content. Make frequent operations genuinely completable in one or two steps: prefill available information, ask one focused question normally and no more than three essential questions, and present editable previews.
- Require a distinct explicit confirmation for each external or consequential action: lead imports, agent-proposed CRM writes, calendar events, email/WhatsApp messages, and social publishing. Development autonomy does not grant commercial-action autonomy.
- Apply granular, per-agent/per-tool permissions. An agent may access only the user-, client-, lead-, opportunity-, or document-context explicitly authorized for that action; never broaden context implicitly or send a whole mailbox/conversation by default.
- Use Business Scraper only with authorized public sources; retain provenance and collection date, deduplicate, enforce limits, and require preview/approval/export controls. Outlook email remains read-only. Calendar creation must be confirmed and idempotent.
- Treat integrations as real only after their supported connection and operation are verified. An adapter, mock, configured screen, or “connected” label alone is not proof. Future WhatsApp, Instagram, TikTok, Google Calendar, website, and app connections must use supported, verifiable methods.
- Keep documents private and linked to their context; provide image thumbnails and PDF previews when supported without exposing public file URLs, and confirm deletion. Do not claim electronic invoicing is operational; any future fiscal invoicing must use an appropriate external service and must not be activated without authorization.
- Keep tests isolated from real data and credentials. Let the user delete test records; never clean up or delete real records as test housekeeping. Reuse existing code and completed work; do not rebuild working modules or create tasks merely to keep an Agent occupied.
- Replit Agent is authorized to perform development already covered by the user's requirements, including reversible technical choices, without routine confirmation. For ordinary uncertainty choose the simplest reversible option consistent with this mandate. For a real blocker, state the exact missing access or parameter and continue independent work. This does not authorize purchases, upgrades, auto-refills, new paid services, publication, or destructive data changes; each requires a fresh, specific mandate.
- The earlier restriction against using Replit Agent is superseded by the later explicit authorization. Historical VPS/tunnel assumptions and the former product name “UnsightlyLittleComputationalscience” do not override the current Replit project. n8n is a possible future integration, not a requirement to install now.
- Report separately what was requested, actually executed, merged into the main project, tested, and published. Board labels such as Active/IN_PROGRESS/busy do not prove current execution: use timestamped operational evidence when available. The Task Board and run logs are the source of truth for live status, backlog, evidence, and next action; do not copy volatile task states into durable memory. Do not promise 24/7 Agent work or configure recurring monitoring unless explicitly requested.

## Fotografia storica di passaggio — 2026-11-12

Questa è una fotografia da riconvalidare, non lo stato corrente né una fonte sostitutiva del Task Board o dei log:

- L'ispezione iniziale riportava i workflow web/API falliti e il task #79 `IN_PROGRESS`.
- Una verifica successiva del mandato riportava il task #79 `IMPLEMENTED`, senza prova disponibile in quella verifica di merge finale o di test live.
- Prossimo controllo: verificare nel Board/log lo stato effettivo e i risultati dei test del #79; poi verificare workflow e dipendenze esistenti #80–#84, senza duplicare attività.
- I task #85–#90 erano proposte storiche, non requisiti approvati. Riconvalidare il loro stato prima di considerarli.
