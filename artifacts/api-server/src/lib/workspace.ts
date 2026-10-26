import { randomUUID } from "node:crypto";
import { and, eq, desc, sql } from "drizzle-orm";
import { db, workRecords, workSettings } from "@workspace/db";
import { CreateRecordBody, CreateRecordResponse } from "@workspace/api-zod";
import { z } from "zod";

export type Input = z.infer<typeof CreateRecordBody>;
export type RecordData = z.infer<typeof CreateRecordResponse>;
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Store = typeof db | Transaction;

export function fail(status: number, code: string): never {
  throw Object.assign(new Error(code), { status, code });
}

export const userLock = (tx: Transaction, userId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);

export function toRecord(row: typeof workRecords.$inferSelect): RecordData {
  return CreateRecordResponse.parse({
    ...row.payload, id: row.id, kind: row.kind,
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

export async function settings(userId: string) {
  await db.insert(workSettings).values({ userId }).onConflictDoNothing();
  const [row] = await db.select().from(workSettings).where(eq(workSettings.userId, userId));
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

export function validateInput(data: Input, all: RecordData[]) {
  if (!data.title.trim()) fail(400, "TITLE_REQUIRED");
  if (data.kind === "opportunity" && !data.source?.trim()) fail(400, "SOURCE_REQUIRED");
  if (data.website) domain(data.website);
  if (data.dueDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.dueDate) ||
        Number.isNaN(Date.parse(data.dueDate)) ||
        new Date(data.dueDate).toISOString().slice(0, 10) !== data.dueDate) fail(400, "INVALID_DATE");
  }
  for (const [ref, kind] of [[data.clientId, "client"], [data.projectId, "project"]] as const) {
    if (ref && !all.some(r => r.id === ref && r.kind === kind)) fail(400, "INVALID_REFERENCE");
  }
}

export async function saveRecord(userId: string, input: Input, id?: string) {
  return db.transaction(async tx => {
    await userLock(tx, userId);
    const all = await records(userId, tx);
    const old = id ? all.find(r => r.id === id) : undefined;
    if (id && !old) fail(404, "NOT_FOUND");
    if (old && old.kind !== input.kind) fail(400, "KIND_IMMUTABLE");
    validateInput(input, all);
    if (all.some(r => r.id !== id && isDuplicate(input, r))) fail(409, "DUPLICATE");
    const now = new Date();
    const content = input.content ?? "";
    const versions = [...(old?.versions ?? [])];
    if (!old || content !== old.content) {
      if (versions.length >= 1000) fail(400, "VERSION_LIMIT");
      versions.push({ savedAt: now.toISOString(), content });
    }
    const recordId = id ?? randomUUID();
    const [row] = await tx.insert(workRecords).values({
      userId, id: recordId, kind: input.kind,
      payload: { ...input, title: input.title.trim(), content, versions },
      createdAt: old ? new Date(old.createdAt) : now, updatedAt: now,
    }).onConflictDoUpdate({
      target: [workRecords.userId, workRecords.id],
      set: { payload: { ...input, title: input.title.trim(), content, versions }, updatedAt: now },
    }).returning();
    return toRecord(row!);
  });
}
