import { randomUUID } from "node:crypto";
import { and, eq, desc, sql } from "drizzle-orm";
import { db, agentInstructionVersions, opportunityStageHistory, workRecords, workSettings } from "@workspace/db";
import { CreateRecordBody, CreateRecordResponse } from "@workspace/api-zod";
import { z } from "zod";
import { validateAllowedActions } from "./agentActions";
import { parseOutputSchema } from "./structuredOutput";
import { getAiModel, NO_FALLBACK_MODEL } from "./aiModels";
import { preservePromptCasePlan } from "./promptCasePlan";

export type Input = z.infer<typeof CreateRecordBody>;
export type RecordData = z.infer<typeof CreateRecordResponse>;
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Store = typeof db | Transaction;

export function fail(status: number, code: string, details?: { existingRecordId?: string }): never {
  throw Object.assign(new Error(code), { status, code, ...details });
}

export const opportunityStageValues = [
  "new", "qualified", "contact_due", "conversation", "proposal_sent", "negotiation", "won", "lost",
] as const;
export type OpportunityStage = typeof opportunityStageValues[number];

const stageAliases: Record<string, OpportunityStage> = {
  new: "new",
  qualified: "qualified",
  contact_due: "contact_due",
  contacted: "contact_due",
  conversation: "conversation",
  proposal_sent: "proposal_sent",
  proposal: "proposal_sent",
  negotiation: "negotiation",
  won: "won",
  lost: "lost",
  discarded: "lost",
};
const stageProbability: Record<OpportunityStage, number> = {
  new: 10, qualified: 25, contact_due: 30, conversation: 50,
  proposal_sent: 65, negotiation: 80, won: 100, lost: 0,
};
const calendarDateText = (value: string | Date) =>
  value instanceof Date
    ? Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10)
    : value;
export const isCalendarDate = (value: string | Date) => {
  const text = calendarDateText(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    !Number.isNaN(Date.parse(text)) &&
    new Date(text).toISOString().slice(0, 10) === text;
};

export function normalizeOpportunityStage(value?: string): OpportunityStage {
  const stage = stageAliases[value?.trim().toLowerCase() || "new"];
  if (!stage) fail(400, "INVALID_OPPORTUNITY_STAGE");
  return stage;
}

/** Accepts "@name", "name" or an instagram.com profile URL; returns the bare username or "" when empty. */
export function normalizeInstagramUsername(value: string | undefined | null): string {
  let raw = (value ?? "").trim();
  if (!raw) return "";
  const url = raw.match(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([^/?#]+)/i);
  if (url) raw = url[1]!;
  raw = raw.replace(/^@+/, "").trim().toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(raw)) fail(400, "INVALID_INSTAGRAM_USERNAME");
  return raw;
}

export function normalizeInput(input: Input): Input {
  if (input.instagram !== undefined) {
    const instagram = normalizeInstagramUsername(input.instagram);
    input = { ...input, instagram: instagram || undefined };
  }
  if (input.kind !== "opportunity") return input;
  const status = normalizeOpportunityStage(input.status);
  return {
    ...input,
    status,
    probability: input.probability ?? (status === "won" ? 100 : status === "lost" ? 0 : stageProbability[status]),
    nextAction: input.nextAction?.trim() || input.nextStep?.trim() || undefined,
  };
}

export const userLock = (tx: Transaction, userId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);

export function toRecord(row: typeof workRecords.$inferSelect): RecordData {
  const stage = row.kind === "opportunity"
    ? normalizeOpportunityStage(typeof row.payload.status === "string" ? row.payload.status : undefined)
    : undefined;
  const payload = row.kind === "opportunity" ? {
    ...row.payload,
    status: stage,
    nextAction: typeof row.payload.nextAction === "string" && row.payload.nextAction.trim()
      ? row.payload.nextAction
      : typeof row.payload.nextStep === "string" ? row.payload.nextStep : undefined,
    probability: typeof row.payload.probability === "number"
      ? row.payload.probability
      : stage === "won" ? 100 : stage === "lost" ? 0 : stageProbability[stage!],
  } : row.payload;
  return CreateRecordResponse.parse({
    ...payload, id: row.id, kind: row.kind,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export async function records(userId: string, store: Store = db) {
  return (await store.select().from(workRecords).where(eq(workRecords.userId, userId))
    .orderBy(desc(workRecords.updatedAt))).map(toRecord);
}

export async function record(userId: string, id: string, store: Store = db) {
  const [row] = await store.select().from(workRecords).where(and(eq(workRecords.userId, userId), eq(workRecords.id, id)));
  if (!row) fail(404, "NOT_FOUND");
  return toRecord(row);
}

export async function settings(userId: string, store: Store = db) {
  await store.insert(workSettings).values({ userId }).onConflictDoNothing();
  const [row] = await store.select().from(workSettings).where(eq(workSettings.userId, userId));
  return row!;
}

const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
export function domain(site: string | undefined) {
  if (!site) return "";
  try {
    const u = new URL(site);
    if (!["http:", "https:"].includes(u.protocol)) fail(400, "INVALID_WEBSITE");
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch { fail(400, "INVALID_WEBSITE"); }
}

export function isDuplicate(a: Input, b: Input) {
  if (a.kind !== "opportunity" || b.kind !== "opportunity") return false;
  const aDomain = domain(a.website), bDomain = domain(b.website);
  return (!!aDomain && aDomain === bDomain) ||
    (normalize(a.title) === normalize(b.title) && normalize(a.area ?? "") === normalize(b.area ?? ""));
}

function equivalentCreateRecord(data: Input, existing: RecordData, updatingId?: string) {
  if (existing.id === updatingId) return false;
  if (data.kind === "opportunity" && existing.kind === "opportunity") {
    const sameQuickCreateIdentity =
      normalize(data.title) === normalize(existing.title) &&
      normalize(data.contact ?? "") === normalize(existing.contact ?? "");
    return sameQuickCreateIdentity || isDuplicate(data, existing);
  }
  return !updatingId && data.kind === "prompt" && existing.kind === "prompt" &&
    normalize(data.title) === normalize(existing.title);
}

export function validateInput(data: Input, all: RecordData[], options?: { allowLegacyIncompleteAction?: boolean }) {
  if (!data.title.trim()) fail(400, "TITLE_REQUIRED");
  if (data.kind === "agent") {
    validateAllowedActions(data.allowedActions);
    parseOutputSchema(data.outputSchema);
    if ((data.aiProvider ?? "openai") !== "openai") fail(400, "AI_PROVIDER_UNSUPPORTED");
    if (data.aiModel && !getAiModel(data.aiModel)) fail(400, "AI_MODEL_UNSUPPORTED");
    if (data.aiFallbackModel && data.aiFallbackModel !== NO_FALLBACK_MODEL && !getAiModel(data.aiFallbackModel)) {
      fail(400, "AI_MODEL_UNSUPPORTED");
    }
  }
  if (data.kind === "opportunity") {
    const stage = normalizeOpportunityStage(data.status);
    if (!data.source?.trim()) fail(400, "SOURCE_REQUIRED");
    if (!options?.allowLegacyIncompleteAction && stage !== "won" && stage !== "lost") {
      if (!data.nextAction?.trim() && !data.nextStep?.trim()) fail(400, "NEXT_ACTION_REQUIRED");
      if (!data.nextActionDate) fail(400, "NEXT_ACTION_DATE_REQUIRED");
    }
    for (const date of [data.nextActionDate, data.lastContactDate]) {
      if (date && !isCalendarDate(date)) fail(400, "INVALID_DATE");
    }
  }
  if (data.website) domain(data.website);
  if (data.dueDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.dueDate) ||
        Number.isNaN(Date.parse(data.dueDate)) ||
        new Date(data.dueDate).toISOString().slice(0, 10) !== data.dueDate) fail(400, "INVALID_DATE");
  }
  for (const [ref, kind] of [
    [data.clientId, "client"], [data.projectId, "project"],
    [data.convertedClientId, "client"], [data.sourceOpportunityId, "opportunity"],
  ] as const) {
    if (ref && !all.some(r => r.id === ref && r.kind === kind)) fail(400, "INVALID_REFERENCE");
  }
  if (data.convertedClientId && data.kind !== "opportunity") fail(400, "INVALID_REFERENCE");
  if (data.sourceOpportunityId && data.kind !== "client") fail(400, "INVALID_REFERENCE");
}

export async function saveRecord(userId: string, input: Input, id?: string, store: Store = db) {
  const persist = async (tx: Transaction) => {
    await userLock(tx, userId);
    const data = normalizeInput(input);
    const all = await records(userId, tx);
    const old = id ? all.find(r => r.id === id) : undefined;
    if (id && !old) fail(404, "NOT_FOUND");
    if (old && old.kind !== data.kind) fail(400, "KIND_IMMUTABLE");
    validateInput(data, all);
    const duplicate = all.find((r) => equivalentCreateRecord(data, r, id));
    if (duplicate) fail(409, "DUPLICATE", { existingRecordId: duplicate.id });
    const now = new Date();
    const content = data.content ?? "";
    const allowedActions = data.kind === "agent" ? validateAllowedActions(data.allowedActions) : undefined;
    const structuredSchema = data.kind === "agent" ? parseOutputSchema(data.outputSchema) ?? null : null;
    const agentConfig = data.kind === "agent" ? {
      aiProvider: data.aiProvider ?? "openai",
      ...(data.aiModel ? { aiModel: data.aiModel } : {}),
      aiFallbackModel: data.aiFallbackModel ?? "gpt-4.1-mini",
      maxTokens: Math.max(1024, Math.min(4096, data.maxTokens ?? 2048)),
    } : {};
    const versions = [...(old?.versions ?? [])];
    if (!old || content !== old.content) {
      if (versions.length >= 1000) fail(400, "VERSION_LIMIT");
      versions.push({ savedAt: now.toISOString(), content });
    }
    const recordId = id ?? randomUUID();
    const priorStage = old?.kind === "opportunity" ? normalizeOpportunityStage(old.status) : undefined;
    const [priorPayload] = old?.kind === 'prompt' ? await tx.select({ payload: workRecords.payload }).from(workRecords)
      .where(and(eq(workRecords.userId, userId), eq(workRecords.id, recordId))) : [];
    const payload = preservePromptCasePlan({
      ...data,
      ...(data.kind === "agent" ? { allowedActions, ...agentConfig } : {}),
      title: data.title.trim(), content, versions,
      ...(data.kind === "opportunity" ? {
        nextActionDate: data.nextActionDate ? calendarDateText(data.nextActionDate) : undefined,
        lastContactDate: data.lastContactDate ? calendarDateText(data.lastContactDate) : undefined,
      } : {}),
    }, priorPayload?.payload);
    const [row] = await tx.insert(workRecords).values({
      userId, id: recordId, kind: data.kind,
      payload,
      createdAt: old ? new Date(old.createdAt) : now, updatedAt: now,
    }).onConflictDoUpdate({
      target: [workRecords.userId, workRecords.id],
      set: { payload, updatedAt: now },
    }).returning();
    if (data.kind === "opportunity") {
      const nextStage = normalizeOpportunityStage(data.status);
      if (!priorStage || priorStage !== nextStage) {
        await tx.insert(opportunityStageHistory).values({
          id: randomUUID(), userId, opportunityId: recordId,
          fromStage: priorStage ?? null, toStage: nextStage, changedAt: now,
        });
      }
    }
    if (data.kind === "agent" && (
      !old ||
      old.title !== data.title ||
      (old.content ?? "") !== content ||
      (old.context ?? "") !== (data.context ?? "") ||
      (old.constraints ?? "") !== (data.constraints ?? "") ||
      (old.outputSchema ?? "") !== (data.outputSchema ?? "")
    )) {
      const [latest] = await tx.select({
        version: sql<number>`coalesce(max(${agentInstructionVersions.version}), 0)::int`,
      }).from(agentInstructionVersions).where(and(
        eq(agentInstructionVersions.userId, userId),
        eq(agentInstructionVersions.agentId, recordId),
      ));
      await tx.insert(agentInstructionVersions).values({
        userId,
        agentId: recordId,
        version: (latest?.version ?? 0) + 1,
        title: data.title.trim(),
        instructions: content,
        context: data.context ?? "",
        constraints: data.constraints ?? "",
        outputSchema: structuredSchema,
        createdAt: now,
      });
    }
    return toRecord(row!);
  };
  return store === db ? db.transaction(persist) : persist(store as Transaction);
}
