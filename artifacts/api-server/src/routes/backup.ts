import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, workRecords, workSettings } from "@workspace/db";
import {
  ExportBackupResponse, RestoreBackupBody, ImportOpportunitiesBody, RestoreBackupResponse,
} from "@workspace/api-zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { records, settings, validateInput, isDuplicate, userLock, fail } from "../lib/workspace";
import { csvOpportunities } from "../lib/csvImport";

const router: IRouter = Router();
router.use(privateAccess);
router.get("/backup", async (req, res) => {
  const uid = userId(req), prefs = await settings(uid);
  res.json(ExportBackupResponse.parse({
    schemaVersion: 1, records: await records(uid),
    settings: { language: prefs.language, model: prefs.model, maxTokens: prefs.maxTokens },
  }));
});
router.post("/opportunities/import", async (req, res) => {
  const { csv } = ImportOpportunitiesBody.parse(req.body), uid = userId(req);
  const inputs = csvOpportunities(csv);
  const report = await db.transaction(async tx => {
    await userLock(tx, uid);
    const all = await records(uid, tx);
    let imported = 0, skipped = 0;
    for (const input of inputs) {
      validateInput(input, all);
      if (all.some(r => isDuplicate(input, r))) { skipped++; continue; }
      const now = new Date().toISOString(), id = randomUUID();
      const data = { ...input, id, createdAt: now, updatedAt: now, versions: [] };
      await tx.insert(workRecords).values({
        userId: uid, id, kind: "opportunity", payload: data,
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
  const report = await db.transaction(async tx => {
    await userLock(tx, uid);
    const existing = await records(uid, tx);
    const merged = [...existing.filter(r => !ids.has(r.id)), ...backup.records];
    for (const item of backup.records) {
      validateInput(item, merged);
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
        set: { payload, createdAt: new Date(createdAt), updatedAt: new Date(updatedAt) },
      });
      accepted.push(item);
      imported++;
    }
    await tx.insert(workSettings).values({ userId: uid, ...backup.settings })
      .onConflictDoUpdate({ target: workSettings.userId, set: backup.settings });
    return { imported, skipped };
  });
  res.json(RestoreBackupResponse.parse(report));
});
export default router;
