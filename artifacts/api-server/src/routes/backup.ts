import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, opportunityActivities, opportunityStageHistory, workRecords, workSettings } from "@workspace/db";
import {
  ExportBackupResponse, RestoreBackupBody, ImportOpportunitiesBody, RestoreBackupResponse,
} from "@workspace/api-zod";
import { isTestDataScope, privateAccess, userId } from "../middlewares/privateAccess";
import { normalizeInput, normalizeOpportunityStage, records, settings, validateInput, isDuplicate, userLock, fail } from "../lib/workspace";
import { csvOpportunities } from "../lib/csvImport";

const router: IRouter = Router();
router.use(privateAccess);
router.get("/backup", async (req, res) => {
  if (isTestDataScope(req)) {
    res.status(403).json({ error: "TEST_EXPORT_DISABLED" });
    return;
  }
  const uid = userId(req), prefs = await settings(uid);
  const [history, activities] = await Promise.all([
    db.select().from(opportunityStageHistory).where(eq(opportunityStageHistory.userId, uid)),
    db.select().from(opportunityActivities).where(eq(opportunityActivities.userId, uid)),
  ]);
  res.json(ExportBackupResponse.parse({
    schemaVersion: 2, records: await records(uid),
    settings: {
      language: prefs.language, model: prefs.model, maxTokens: prefs.maxTokens,
      maxMonthlyTokens: prefs.maxMonthlyTokens,
    },
    opportunityHistory: history.map(row => ({
      id: row.id, opportunityId: row.opportunityId, fromStage: row.fromStage,
      toStage: row.toStage, changedAt: row.changedAt.toISOString(),
    })),
    opportunityActivities: activities.map(row => ({
      id: row.id, opportunityId: row.opportunityId, type: row.type,
      title: row.title, description: row.description, dueDate: row.dueDate,
      status: row.status, priority: row.priority,
      createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
    })),
  }));
});
router.post("/opportunities/import", async (req, res) => {
  const { csv } = ImportOpportunitiesBody.parse(req.body), uid = userId(req);
  const inputs = csvOpportunities(csv);
  const report = await db.transaction(async tx => {
    await userLock(tx, uid);
    const all = await records(uid, tx);
    let imported = 0, skipped = 0;
    for (const rawInput of inputs) {
      const input = normalizeInput(rawInput);
      validateInput(input, all);
      if (all.some(r => isDuplicate(input, r))) { skipped++; continue; }
      const now = new Date().toISOString(), id = randomUUID();
      const data = { ...input, id, createdAt: now, updatedAt: now, versions: [] };
      await tx.insert(workRecords).values({
        userId: uid, id, kind: "opportunity", payload: data,
      });
      await tx.insert(opportunityStageHistory).values({
        id: randomUUID(), userId: uid, opportunityId: id, fromStage: null,
        toStage: normalizeOpportunityStage(data.status), changedAt: new Date(now),
      });
      all.push(data);
      imported++;
    }
    return { imported, skipped };
  });
  res.json(RestoreBackupResponse.parse(report));
});
router.post("/backup", async (req, res) => {
  const backup = RestoreBackupBody.parse(req.body), uid = userId(req);
  if (!/^[a-zA-Z0-9._:-]+$/.test(backup.settings.model)) fail(400, "INVALID_MODEL");
  const ids = new Set<string>();
  for (const item of backup.records) {
    if (!/^[0-9a-f-]{36}$/i.test(item.id) || ids.has(item.id)) fail(400, "BACKUP_IDS");
    ids.add(item.id);
    if (![item.createdAt, item.updatedAt, ...item.versions.map(v => v.savedAt)].every(d => !Number.isNaN(Date.parse(d)))) fail(400, "BACKUP_DATES");
    if (item.versions.length > 1000 || item.versions.some(v => v.content.length > 60000)) fail(400, "BACKUP_VERSIONS");
  }
  for (const item of backup.opportunityHistory ?? []) {
    if (!/^[0-9a-f-]{36}$/i.test(item.id)) fail(400, "BACKUP_HISTORY_IDS");
    if (Number.isNaN(new Date(item.changedAt).getTime())) fail(400, "BACKUP_DATES");
  }
  const activityIds = new Set<string>();
  for (const item of backup.opportunityActivities ?? []) {
    if (!/^[0-9a-f-]{36}$/i.test(item.id) || activityIds.has(item.id)) fail(400, "BACKUP_ACTIVITY_IDS");
    activityIds.add(item.id);
    if (!item.title.trim() || item.title.length > 200 || item.description.length > 10000 ||
        !["call", "email", "meeting", "message", "note", "follow_up"].includes(item.type) ||
        !["open", "completed"].includes(item.status) ||
        !["low", "normal", "high"].includes(item.priority) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate) ||
        Number.isNaN(Date.parse(item.dueDate)) ||
        new Date(item.dueDate).toISOString().slice(0, 10) !== item.dueDate ||
        Number.isNaN(new Date(item.createdAt).getTime()) ||
        Number.isNaN(new Date(item.updatedAt).getTime()) ||
        (item.completedAt && Number.isNaN(new Date(item.completedAt).getTime())) ||
        (item.status === "completed" && !item.completedAt) ||
        (item.status === "open" && item.completedAt)) fail(400, "BACKUP_ACTIVITY_INVALID");
  }
  const report = await db.transaction(async tx => {
    await userLock(tx, uid);
    const existing = await records(uid, tx);
    const merged = [...existing.filter(r => !ids.has(r.id)), ...backup.records];
    for (const item of backup.records) {
      validateInput(item, merged, { allowLegacyIncompleteAction: true });
      const old = existing.find(r => r.id === item.id);
      if (old && old.kind !== item.kind) fail(400, "KIND_IMMUTABLE");
    }
    const accepted = existing.filter(r => !ids.has(r.id));
    let imported = 0, skipped = 0;
    for (const item of backup.records) {
      if (accepted.some(r => isDuplicate(item, r))) { skipped++; continue; }
      const { id, createdAt, updatedAt, ...payload } = item;
      await tx.insert(workRecords).values({
        userId: uid, id, kind: item.kind, payload,
        createdAt: new Date(createdAt), updatedAt: new Date(updatedAt),
      }).onConflictDoUpdate({
        target: [workRecords.userId, workRecords.id],
        // A legacy partial backup has no private case plan: preserve the current one.
        set: { payload: sql`${JSON.stringify(payload)}::jsonb || case when ${workRecords.kind} = 'prompt' and ${workRecords.payload} ? 'promptTestPlan'
          then jsonb_build_object('promptTestPlan', ${workRecords.payload}->'promptTestPlan') else '{}'::jsonb end`,
          createdAt: new Date(createdAt), updatedAt: new Date(updatedAt) },
      });
      accepted.push(item);
      imported++;
    }
    const acceptedOpportunities = new Set(accepted.filter(item => item.kind === "opportunity").map(item => item.id));
    const backupOpportunityIds = new Set(backup.records.filter(item => item.kind === "opportunity").map(item => item.id));
    const existingHistory = await tx.select({ opportunityId: opportunityStageHistory.opportunityId })
      .from(opportunityStageHistory).where(eq(opportunityStageHistory.userId, uid));
    const existingHistoryOpportunities = new Set(existingHistory.map(item => item.opportunityId));
    const historyItems = [...(backup.opportunityHistory ?? [])];
    const historyOpportunityIds = new Set(historyItems.map(item => item.opportunityId));
    for (const item of backup.records.filter(record => record.kind === "opportunity")) {
      if (historyOpportunityIds.has(item.id) || existingHistoryOpportunities.has(item.id)) continue;
      historyItems.push({
        id: randomUUID(), opportunityId: item.id, fromStage: null,
        toStage: normalizeOpportunityStage(item.status), changedAt: new Date(item.createdAt),
      });
    }
    for (const item of historyItems) {
      if (!acceptedOpportunities.has(item.opportunityId)) continue;
      await tx.insert(opportunityStageHistory).values({
        id: item.id, userId: uid, opportunityId: item.opportunityId,
        fromStage: item.fromStage, toStage: item.toStage,
        changedAt: new Date(item.changedAt),
      }).onConflictDoNothing();
    }
    for (const item of backup.opportunityActivities ?? []) {
      if (!acceptedOpportunities.has(item.opportunityId)) {
        if (backupOpportunityIds.has(item.opportunityId)) continue;
        fail(400, "BACKUP_ACTIVITY_REFERENCE");
      }
      await tx.insert(opportunityActivities).values({
        userId: uid,
        id: item.id,
        opportunityId: item.opportunityId,
        type: item.type,
        title: item.title.trim(),
        description: item.description,
        dueDate: item.dueDate,
        status: item.status,
        priority: item.priority,
        createdAt: new Date(item.createdAt),
        updatedAt: new Date(item.updatedAt),
        completedAt: item.completedAt ? new Date(item.completedAt) : null,
      }).onConflictDoUpdate({
        target: [opportunityActivities.userId, opportunityActivities.id],
        set: {
          opportunityId: item.opportunityId,
          type: item.type,
          title: item.title.trim(),
          description: item.description,
          dueDate: item.dueDate,
          status: item.status,
          priority: item.priority,
          createdAt: new Date(item.createdAt),
          updatedAt: new Date(item.updatedAt),
          completedAt: item.completedAt ? new Date(item.completedAt) : null,
        },
      });
    }
    await tx.insert(workSettings).values({ userId: uid, ...backup.settings })
      .onConflictDoUpdate({ target: workSettings.userId, set: backup.settings });
    return { imported, skipped };
  });
  res.json(RestoreBackupResponse.parse(report));
});
export default router;
