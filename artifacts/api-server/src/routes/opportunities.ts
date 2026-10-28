import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  ConvertWonOpportunityParams,
  ConvertWonOpportunityResponse,
  CreateRecordBody,
  GetOpportunityHistoryParams,
  GetOpportunityHistoryResponse,
} from "@workspace/api-zod";
import { db, opportunityStageHistory, workRecords } from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, normalizeOpportunityStage, records, toRecord, userLock, validateInput } from "../lib/workspace";

const router: IRouter = Router();
router.use(privateAccess);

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
