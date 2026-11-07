import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  ConvertWonOpportunityParams,
  ConvertWonOpportunityResponse,
  CreateRecordBody,
  GetOpportunityAcquisitionProvenanceParams,
  GetOpportunityAcquisitionProvenanceResponse,
  GetOpportunityHistoryParams,
  GetOpportunityHistoryResponse,
} from "@workspace/api-zod";
import {
  acquisitionStrategies,
  businessScraperCandidates,
  businessScraperScans,
  db,
  leadAcquisitionProvenance,
  leadInbox,
  opportunityStageHistory,
  workRecords,
} from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, normalizeOpportunityStage, records, toRecord, userLock, validateInput } from "../lib/workspace";

const router: IRouter = Router();
router.use(privateAccess);

router.get("/opportunities/:opportunityId/acquisition-provenance", async (req, res): Promise<void> => {
  const { opportunityId } = GetOpportunityAcquisitionProvenanceParams.parse(req.params);
  const uid = userId(req);
  const opportunity = (await records(uid)).find(record => record.id === opportunityId && record.kind === "opportunity");
  if (!opportunity) fail(404, "NOT_FOUND");

  const rows = await db.select({
    leadId: leadInbox.id,
    leadName: leadInbox.name,
    companyName: leadInbox.companyName,
    strategyId: leadAcquisitionProvenance.strategyId,
    strategyTitle: acquisitionStrategies.title,
    scanId: businessScraperScans.id,
    scanProvider: businessScraperScans.provider,
    scanSector: businessScraperScans.sector,
    scanNiche: businessScraperScans.niche,
    scanLocation: businessScraperScans.location,
    scanCreatedAt: businessScraperScans.createdAt,
    candidateId: businessScraperCandidates.id,
    candidateName: businessScraperCandidates.businessName,
    candidateSourceProvider: businessScraperCandidates.sourceProvider,
    sourceUrl: businessScraperCandidates.sourceUrl,
    collectedAt: businessScraperCandidates.collectedAt,
  }).from(leadAcquisitionProvenance)
    .innerJoin(leadInbox, and(
      eq(leadInbox.userId, leadAcquisitionProvenance.userId),
      eq(leadInbox.id, leadAcquisitionProvenance.leadId),
    ))
    .innerJoin(businessScraperScans, and(
      eq(businessScraperScans.userId, leadAcquisitionProvenance.userId),
      eq(businessScraperScans.id, leadAcquisitionProvenance.scanId),
    ))
    .innerJoin(businessScraperCandidates, and(
      eq(businessScraperCandidates.userId, leadAcquisitionProvenance.userId),
      eq(businessScraperCandidates.id, leadAcquisitionProvenance.candidateId),
    ))
    .leftJoin(acquisitionStrategies, and(
      eq(acquisitionStrategies.userId, leadAcquisitionProvenance.userId),
      eq(acquisitionStrategies.id, leadAcquisitionProvenance.strategyId!),
    ))
    .where(and(
      eq(leadAcquisitionProvenance.userId, uid),
      eq(leadAcquisitionProvenance.opportunityId, opportunityId),
    ))
    .orderBy(asc(leadAcquisitionProvenance.createdAt));

  res.json(GetOpportunityAcquisitionProvenanceResponse.parse({
    items: rows.map(row => ({
      ...row,
      scanCreatedAt: row.scanCreatedAt.toISOString(),
      collectedAt: row.collectedAt.toISOString(),
    })),
  }));
});

router.get("/opportunities/:opportunityId/history", async (req, res): Promise<void> => {
  const { opportunityId } = GetOpportunityHistoryParams.parse(req.params);
  const uid = userId(req);
  const opportunity = (await records(uid)).find(record => record.id === opportunityId && record.kind === "opportunity");
  if (!opportunity) fail(404, "NOT_FOUND");

  const rows = await db.select().from(opportunityStageHistory)
    .where(and(eq(opportunityStageHistory.userId, uid), eq(opportunityStageHistory.opportunityId, opportunityId)))
    .orderBy(asc(opportunityStageHistory.changedAt));
  const history = rows.length ? rows.map(row => ({
    id: row.id,
    opportunityId: row.opportunityId,
    fromStage: row.fromStage ? normalizeOpportunityStage(row.fromStage) : null,
    toStage: normalizeOpportunityStage(row.toStage),
    changedAt: row.changedAt.toISOString(),
  })) : [{
    id: `legacy-${opportunityId}`,
    opportunityId,
    fromStage: null,
    toStage: normalizeOpportunityStage(opportunity.status),
    changedAt: opportunity.createdAt,
  }];
  res.json(GetOpportunityHistoryResponse.parse(history));
});

router.post("/opportunities/:opportunityId/convert", async (req, res): Promise<void> => {
  const { opportunityId } = ConvertWonOpportunityParams.parse(req.params);
  const uid = userId(req);
  const result = await db.transaction(async tx => {
    await userLock(tx, uid);
    const all = await records(uid, tx);
    const opportunity = all.find(record => record.id === opportunityId && record.kind === "opportunity");
    if (!opportunity) fail(404, "NOT_FOUND");
    if (normalizeOpportunityStage(opportunity.status) !== "won") fail(409, "OPPORTUNITY_NOT_WON");

    if (opportunity.convertedClientId) {
      const client = all.find(record => record.id === opportunity.convertedClientId && record.kind === "client");
      if (!client || client.sourceOpportunityId !== opportunityId) fail(409, "CONVERSION_LINK_INVALID");
      return { opportunity, client, alreadyConverted: true };
    }

    const clientId = randomUUID();
    const input = CreateRecordBody.parse({
      kind: "client",
      title: opportunity.title,
      contact: opportunity.contact,
      website: opportunity.website,
      sector: opportunity.sector,
      area: opportunity.area,
      content: opportunity.notes ?? opportunity.content,
      sourceOpportunityId: opportunityId,
    });
    validateInput(input, all);

    const now = new Date();
    const clientPayload = { ...input, title: input.title.trim(), content: input.content ?? "", versions: [] };
    const [clientRow] = await tx.insert(workRecords).values({
      userId: uid, id: clientId, kind: "client", payload: clientPayload,
      createdAt: now, updatedAt: now,
    }).returning();

    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...opportunityPayload } = opportunity;
    const [opportunityRow] = await tx.update(workRecords).set({
      payload: { ...opportunityPayload, convertedClientId: clientId },
      updatedAt: now,
    }).where(and(eq(workRecords.userId, uid), eq(workRecords.id, opportunityId))).returning();

    return {
      opportunity: toRecord(opportunityRow!),
      client: toRecord(clientRow!),
      alreadyConverted: false,
    };
  });
  res.json(ConvertWonOpportunityResponse.parse(result));
});

export default router;
