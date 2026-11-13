---
name: NEXTFORM operating mandate
description: Durable product scope, safety boundaries, and operating/reporting rules for NEXTFORM AI.
---

# NEXTFORM-CODEX-20261112

NEXTFORM AI is the user's privately owned and exclusively managed agency workspace, not a public website. Its central product goal is usable AI agents with chat, memory, and explicitly authorized tools; CRM, clients, opportunities, activities, projects, documents, and prompts provide context.

The acquisition goal is a traceable workflow from authorized public-company research through sourced analysis, clearly labeled hypotheses, editable proposals, and user-controlled agent creation/testing. Never invent leads, sources, or usage; unavailable usage is unknown. Preserve source and collection date, deduplicate, and retain preview/approval controls.

The interface is fully Italian and Spanish with a persisted language choice. Preserve personal/user-authored content. Frequent operations should genuinely take one or two steps; prefill available data, ask one focused question normally and at most three essential questions, and show editable previews.

Require granular, per-agent/per-tool permissions and limit access to the user, client, lead, opportunity, or document context explicitly authorized for the action. Never broaden context implicitly or pass a whole mailbox/conversation by default. Require separate explicit user confirmation for each lead import, CRM write proposed by an agent, calendar event, outgoing email or WhatsApp message, and social publication. Development autonomy does not authorize commercial actions. Outlook email is read-only. Calendar writes remain manually confirmed and idempotent: persist each confirmed intent before the remote write, scope it to the user and connected account, reconcile uncertain outcomes by reading for the same provider transaction marker before retrying, and give a new marker only to a distinct confirmed intent. Keep the event payload encrypted and expose only safe status and event ID. Treat adapters, mocks, and UI states as non-live until the supported connection and operation have been verified.

Protect user and customer isolation, keep credentials server-side, and keep documents private and linked to their context. Provide image thumbnails and PDF previews when supported without public file URLs, and confirm document deletion. Do not present electronic invoicing as operational; any future fiscal invoicing requires an appropriate external service and explicit authorization. Tests use isolated data/credentials; the user may delete test records, but real records must never be removed as test cleanup.

For agent CRM capabilities, an explicitly stored per-agent action allowlist is authoritative, including an empty list; never add a disabled action during chat resolution or save. Agents with no stored allowlist retain legacy defaults. Creating CRM records still requires the user's explicit confirmation.

Reuse existing code and verified completed work. Replit Agent is authorized for development already within scope and reversible technical decisions without routine confirmation. Choose simple reversible defaults; report exact missing access/parameters for real blockers and proceed with independent work. Do not buy, upgrade, enable auto-refills, add paid services, publish, or destructively modify data without a fresh specific mandate. The previous ban on Replit Agent is superseded by the later explicit authorization. Old VPS/tunnel assumptions and the former project name do not override the current Replit project; n8n is future-only, not an installation requirement.

**Why:** The user consolidated these ownership, product, language, privacy, confirmation, cost, and development boundaries as the standing NEXTFORM mandate.

**How to apply:** Use these durable constraints when extending or verifying NEXTFORM AI. For current task state, backlog, run evidence, and next action, consult the Task Board and timestamped logs; never infer active execution from a status badge or promise continuous Agent operation.

**Why:** An implicit baseline grant can bypass an agent owner's explicit permission choice; missing legacy configuration must remain distinguishable from an explicit denial.

**How to apply:** Treat null/absent permissions as legacy only where compatibility is required, preserve explicit allowlists end-to-end, and test both denied proposals and confirmation-gated writes.

**Why:** A provider response can be lost after a Calendar event was created, so a browser-only retry can repeat an external side effect.

**How to apply:** Keep the confirmation and operation marker stable through reloads and retries; read-only reconciliation must precede any repeated Calendar write.
