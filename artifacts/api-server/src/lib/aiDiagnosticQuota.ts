import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, lt, sql } from "drizzle-orm";
import { aiDiagnosticCalls, db } from "@workspace/db";
import { fail } from "./workspace";

export const AI_DIAGNOSTIC_CALL_LIMIT = 10;
export const AI_DIAGNOSTIC_WINDOW_MS = 60 * 60 * 1000;
const LEDGER_RETENTION_MS = 24 * 60 * 60 * 1000;

export async function getAiDiagnosticQuota(userId: string, now = new Date()) {
  const windowStart = new Date(now.getTime() - AI_DIAGNOSTIC_WINDOW_MS);
  const [stats] = await db.select({
    used: sql<number>`count(*)::int`,
  }).from(aiDiagnosticCalls).where(and(
    eq(aiDiagnosticCalls.userId, userId),
    gte(aiDiagnosticCalls.calledAt, windowStart),
  ));
  const used = Number(stats?.used ?? 0);
  const [oldest] = await db.select({
    calledAt: aiDiagnosticCalls.calledAt,
  }).from(aiDiagnosticCalls).where(and(
    eq(aiDiagnosticCalls.userId, userId),
    gte(aiDiagnosticCalls.calledAt, windowStart),
  )).orderBy(asc(aiDiagnosticCalls.calledAt)).limit(1);
  return {
    limit: AI_DIAGNOSTIC_CALL_LIMIT,
    used,
    remaining: Math.max(0, AI_DIAGNOSTIC_CALL_LIMIT - used),
    resetAt: oldest?.calledAt
      ? new Date(oldest.calledAt.getTime() + AI_DIAGNOSTIC_WINDOW_MS).toISOString()
      : null,
  };
}

export async function reserveAiDiagnosticCall(userId: string, runId: string): Promise<void> {
  const now = new Date();
  const windowStart = new Date(now.getTime() - AI_DIAGNOSTIC_WINDOW_MS);
  const retentionStart = new Date(now.getTime() - LEDGER_RETENTION_MS);

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);
    await tx.delete(aiDiagnosticCalls).where(and(
      eq(aiDiagnosticCalls.userId, userId),
      lt(aiDiagnosticCalls.calledAt, retentionStart),
    ));
    const [recent] = await tx.select({
      count: sql<number>`count(*)::int`,
    }).from(aiDiagnosticCalls).where(and(
      eq(aiDiagnosticCalls.userId, userId),
      gte(aiDiagnosticCalls.calledAt, windowStart),
    ));
    if ((recent?.count ?? 0) >= AI_DIAGNOSTIC_CALL_LIMIT) {
      fail(429, "AI_DIAGNOSTIC_RATE_LIMIT");
    }
    await tx.insert(aiDiagnosticCalls).values({
      id: randomUUID(),
      userId,
      runId,
      calledAt: now,
    });
  });
}
