import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateOpportunityActivityBody,
  CreateOpportunityActivityParams,
  CreateOpportunityActivityResponse,
  GetOpportunityTimelineParams,
  GetOpportunityTimelineResponse,
  ListActivitiesQueryParams,
  ListActivitiesResponse,
  UpdateActivityBody,
  UpdateActivityParams,
  UpdateActivityResponse,
} from "@workspace/api-zod";
import { db, opportunityActivities, opportunityStageHistory, workRecords } from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, isCalendarDate, normalizeOpportunityStage, record, userLock } from "../lib/workspace";
import { publishDomainEvent } from "../lib/webhookDelivery";

const router: IRouter = Router();
router.use(privateAccess);

function activityResponse(row: typeof opportunityActivities.$inferSelect) {
  return {
    id: row.id,
    opportunityId: row.opportunityId,
    type: row.type,
    title: row.title,
    description: row.description,
    dueDate: row.dueDate,
    status: row.status,
    priority: row.priority,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

router.get("/activities", async (req, res): Promise<void> => {
  const query = ListActivitiesQueryParams.parse(req.query);
  if ((query.dueFrom && !isCalendarDate(query.dueFrom)) ||
      (query.dueTo && !isCalendarDate(query.dueTo))) fail(400, "INVALID_DATE");
  if (query.dueFrom && query.dueTo && query.dueFrom > query.dueTo) fail(400, "INVALID_DATE_RANGE");

  const uid = userId(req);
  const where = [eq(opportunityActivities.userId, uid)];
  if (query.status) where.push(eq(opportunityActivities.status, query.status));
  if (query.priority) where.push(eq(opportunityActivities.priority, query.priority));
  if (query.dueFrom) where.push(gte(opportunityActivities.dueDate, query.dueFrom));
  if (query.dueTo) where.push(lte(opportunityActivities.dueDate, query.dueTo));
  if (query.opportunityId) where.push(eq(opportunityActivities.opportunityId, query.opportunityId));

  const rows = await db.select({
    activity: opportunityActivities,
    opportunityPayload: workRecords.payload,
  }).from(opportunityActivities).innerJoin(
    workRecords,
    and(
      eq(opportunityActivities.userId, workRecords.userId),
      eq(opportunityActivities.opportunityId, workRecords.id),
    ),
  ).where(and(...where))
    .orderBy(asc(opportunityActivities.dueDate), desc(opportunityActivities.createdAt), desc(opportunityActivities.id))
    .limit(query.limit ?? 500).offset(query.offset ?? 0);
  res.json(ListActivitiesResponse.parse(rows.map(({ activity, opportunityPayload }) => ({
    ...activityResponse(activity),
    opportunityTitle: typeof opportunityPayload.title === "string" ? opportunityPayload.title : "",
  }))));
});

router.post("/opportunities/:opportunityId/activities", async (req, res): Promise<void> => {
  const { opportunityId } = CreateOpportunityActivityParams.parse(req.params);
  const input = CreateOpportunityActivityBody.parse(req.body);
  const uid = userId(req);
  const opportunity = await record(uid, opportunityId);
  if (opportunity.kind !== "opportunity") fail(404, "NOT_FOUND");
  if (!isCalendarDate(input.dueDate)) fail(400, "INVALID_DATE");

  const now = new Date();
  const recentThreshold = new Date(now.getTime() - 2 * 60_000);
  const title = input.title.trim().normalize("NFKC").replace(/\s+/g, " ").toLocaleLowerCase();
  const result = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    if (input.idempotencyKey) {
      const [existing] = await tx.select().from(opportunityActivities).where(and(
        eq(opportunityActivities.userId, uid),
        eq(opportunityActivities.idempotencyKey, input.idempotencyKey),
      )).limit(1);
      if (existing) {
        if (existing.opportunityId !== opportunityId) {
          fail(409, "DUPLICATE", { existingRecordId: existing.id });
        }
        return { row: existing, replay: true };
      }
    }
    const recentActivities = await tx.select().from(opportunityActivities).where(and(
      eq(opportunityActivities.userId, uid),
      eq(opportunityActivities.opportunityId, opportunityId),
      eq(opportunityActivities.type, input.type),
      eq(opportunityActivities.dueDate, input.dueDate),
      gte(opportunityActivities.createdAt, recentThreshold),
    )).limit(50);
    const existing = recentActivities.find((activity) =>
      activity.title.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase() === title,
    );
    if (existing) fail(409, "DUPLICATE", { existingRecordId: existing.id });

    const status = input.status ?? "open";
    const [created] = await tx.insert(opportunityActivities).values({
      userId: uid,
      id: randomUUID(),
      opportunityId,
      idempotencyKey: input.idempotencyKey ?? null,
      type: input.type,
      title: input.title.trim(),
      description: input.description?.trim() ?? "",
      dueDate: input.dueDate,
      status,
      priority: input.priority ?? "normal",
      createdAt: now,
      updatedAt: now,
      completedAt: status === "completed" ? now : null,
    }).returning();
    return { row: created!, replay: false };
  });
  if (!result.replay) await publishDomainEvent(uid, "activity.created", "activity", result.row.id);
  res.status(result.replay ? 200 : 201).json(CreateOpportunityActivityResponse.parse(activityResponse(result.row)));
});

router.put("/activities/:activityId", async (req, res): Promise<void> => {
  const { activityId } = UpdateActivityParams.parse(req.params);
  const input = UpdateActivityBody.parse(req.body);
  if (!input.title.trim()) fail(400, "TITLE_REQUIRED");
  if (!isCalendarDate(input.dueDate)) fail(400, "INVALID_DATE");

  const uid = userId(req);
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(opportunityActivities).where(and(
      eq(opportunityActivities.userId, uid),
      eq(opportunityActivities.id, activityId),
    )).for("update").limit(1);
    if (!current) fail(404, "NOT_FOUND");

    const now = new Date();
    const completedAt = input.status === "completed"
      ? current.status === "completed" ? current.completedAt ?? now : now
      : null;
    const [updated] = await tx.update(opportunityActivities).set({
      type: input.type,
      title: input.title.trim(),
      description: input.description.trim(),
      dueDate: input.dueDate,
      status: input.status,
      priority: input.priority,
      updatedAt: now,
      completedAt,
    }).where(and(
      eq(opportunityActivities.userId, uid),
      eq(opportunityActivities.id, activityId),
    )).returning();
    return updated!;
  });
  res.json(UpdateActivityResponse.parse(activityResponse(result)));
});

router.delete("/activities/:activityId", async (req, res): Promise<void> => {
  const { activityId } = UpdateActivityParams.parse(req.params);
  const uid = userId(req);
  const [deleted] = await db.delete(opportunityActivities).where(and(
    eq(opportunityActivities.userId, uid),
    eq(opportunityActivities.id, activityId),
  )).returning({ id: opportunityActivities.id });
  if (!deleted) fail(404, "NOT_FOUND");
  res.status(204).end();
});

router.get("/opportunities/:opportunityId/timeline", async (req, res): Promise<void> => {
  const { opportunityId } = GetOpportunityTimelineParams.parse(req.params);
  const uid = userId(req);
  const opportunity = await record(uid, opportunityId);
  if (opportunity.kind !== "opportunity") fail(404, "NOT_FOUND");

  const [stageRows, activityRows] = await Promise.all([
    db.select().from(opportunityStageHistory).where(and(
      eq(opportunityStageHistory.userId, uid),
      eq(opportunityStageHistory.opportunityId, opportunityId),
    )).orderBy(asc(opportunityStageHistory.changedAt)),
    db.select().from(opportunityActivities).where(and(
      eq(opportunityActivities.userId, uid),
      eq(opportunityActivities.opportunityId, opportunityId),
    )),
  ]);

  const timeline = stageRows.length
    ? stageRows.map((row) => ({
        id: row.id,
        entryType: "stage_change" as const,
        occurredAt: row.changedAt.toISOString(),
        fromStage: row.fromStage ? normalizeOpportunityStage(row.fromStage) : null,
        toStage: normalizeOpportunityStage(row.toStage),
        activityType: null,
        title: null,
        description: null,
        dueDate: null,
        status: null,
        priority: null,
        createdAt: null,
        updatedAt: null,
        completedAt: null,
      }))
    : [{
        id: `legacy-${opportunityId}`,
        entryType: "stage_change" as const,
        occurredAt: opportunity.createdAt,
        fromStage: null,
        toStage: normalizeOpportunityStage(opportunity.status),
        activityType: null,
        title: null,
        description: null,
        dueDate: null,
        status: null,
        priority: null,
        createdAt: null,
        updatedAt: null,
        completedAt: null,
      }];

  const entries = [
    ...timeline,
    ...activityRows.map((row) => ({
      id: row.id,
      entryType: "activity" as const,
      occurredAt: row.updatedAt.toISOString(),
      fromStage: null,
      toStage: null,
      activityType: row.type,
      title: row.title,
      description: row.description,
      dueDate: row.dueDate,
      status: row.status,
      priority: row.priority,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
    })),
  ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id));

  res.json(GetOpportunityTimelineResponse.parse(entries));
});

export default router;
