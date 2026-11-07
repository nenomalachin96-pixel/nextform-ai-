import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import {
  businessScraperAudit,
  businessScraperCandidates,
  businessScraperScans,
  db,
  leadAcquisitionProvenance,
  type BusinessScraperCandidate,
} from "@workspace/db";
import { fail, type Store } from "./workspace";

export async function linkScraperCandidateToLead(
  store: Store,
  userId: string,
  leadId: string,
  candidate: BusinessScraperCandidate,
  opportunityId?: string | null,
) {
  const [scan] = await store.select({
    id: businessScraperScans.id,
    acquisitionStrategyId: businessScraperScans.acquisitionStrategyId,
  }).from(businessScraperScans).where(and(
    eq(businessScraperScans.userId, userId),
    eq(businessScraperScans.id, candidate.scanId),
  ));
  if (!scan) fail(409, "BUSINESS_SCRAPER_PROVENANCE_INVALID");

  await store.insert(leadAcquisitionProvenance).values({
    userId,
    id: randomUUID(),
    leadId,
    scanId: candidate.scanId,
    candidateId: candidate.id,
    strategyId: scan.acquisitionStrategyId,
    opportunityId: opportunityId ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: [leadAcquisitionProvenance.userId, leadAcquisitionProvenance.candidateId],
    set: {
      leadId,
      scanId: candidate.scanId,
      strategyId: scan.acquisitionStrategyId,
      ...(opportunityId !== undefined ? { opportunityId } : {}),
      updatedAt: new Date(),
    },
  });
}

/**
 * Preserve scraper lineage when a user explicitly links/converts a lead.
 * Legacy imported candidates are backfilled transactionally on that action.
 */
export async function syncLeadOpportunityProvenance(
  store: Store,
  userId: string,
  leadId: string,
  opportunityId: string | null,
) {
  const candidates = await store.select().from(businessScraperCandidates).where(and(
    eq(businessScraperCandidates.userId, userId),
    eq(businessScraperCandidates.importedLeadId, leadId),
  ));
  const existing = await store.select().from(leadAcquisitionProvenance).where(and(
    eq(leadAcquisitionProvenance.userId, userId),
    eq(leadAcquisitionProvenance.leadId, leadId),
  ));
  const existingByCandidate = new Map(existing.map((row) => [row.candidateId, row]));
  let changed = false;

  for (const candidate of candidates) {
    const row = existingByCandidate.get(candidate.id);
    if (!row || row.opportunityId !== opportunityId) changed = true;
    await linkScraperCandidateToLead(store, userId, leadId, candidate, opportunityId);
  }

  const differentLink = opportunityId
    ? or(
      isNull(leadAcquisitionProvenance.opportunityId),
      ne(leadAcquisitionProvenance.opportunityId, opportunityId),
    )
    : isNotNull(leadAcquisitionProvenance.opportunityId);
  const [linked] = await store.update(leadAcquisitionProvenance).set({
    opportunityId,
    updatedAt: new Date(),
  }).where(and(
    eq(leadAcquisitionProvenance.userId, userId),
    eq(leadAcquisitionProvenance.leadId, leadId),
    differentLink,
  )).returning({ id: leadAcquisitionProvenance.id });
  if (linked) changed = true;

  if (changed && opportunityId) {
    await store.insert(businessScraperAudit).values({
      userId,
      id: randomUUID(),
      scanId: candidates[0]?.scanId ?? existing[0]?.scanId ?? null,
      candidateId: candidates[0]?.id ?? existing[0]?.candidateId ?? null,
      action: "lead_opportunity_linked",
      details: { leadId, opportunityId, userConfirmed: true },
      createdAt: new Date(),
    });
  }
}

export async function getLeadAcquisitionProvenance(
  store: Store,
  userId: string,
  leadIds: string[],
) {
  const result = new Map<string, Array<{
    scanId: string;
    candidateId: string;
    strategyId: string | null;
    opportunityId: string | null;
  }>>();
  if (!leadIds.length) return result;
  const rows = await store.select({
    leadId: leadAcquisitionProvenance.leadId,
    scanId: leadAcquisitionProvenance.scanId,
    candidateId: leadAcquisitionProvenance.candidateId,
    strategyId: leadAcquisitionProvenance.strategyId,
    opportunityId: leadAcquisitionProvenance.opportunityId,
  }).from(leadAcquisitionProvenance).where(and(
    eq(leadAcquisitionProvenance.userId, userId),
    inArray(leadAcquisitionProvenance.leadId, leadIds),
  ));
  for (const row of rows) {
    const current = result.get(row.leadId) ?? [];
    current.push({
      scanId: row.scanId,
      candidateId: row.candidateId,
      strategyId: row.strategyId,
      opportunityId: row.opportunityId,
    });
    result.set(row.leadId, current);
  }
  return result;
}
