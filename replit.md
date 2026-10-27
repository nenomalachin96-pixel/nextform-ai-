# NEXTFORM AI

Workspace operativo per consulenza IA: prompt, agenti testuali, opportunità, clienti, progetti e bozze.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: managed `DATABASE_URL` and Clerk secrets provisioned through Auth.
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

- Test-only fixture identities are not proof of live sign-in; check the actual Clerk flow with a real signed-in session when possible. A signed-out screenshot cannot verify private pages.
- The proxy routes `/api` separately from the frontend root. The backend must run before the frontend can fetch user data.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
