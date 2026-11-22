import { randomUUID } from 'node:crypto';
import { Router, type IRouter } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, workRecords } from '@workspace/db';
import { privateAccess, userId } from '../middlewares/privateAccess';
import { fail, userLock, type Store } from '../lib/workspace';
import { assertAiRecordVersion } from '../lib/aiRecordVersion';
import { promptCaseListSchema, promptCasePlanSchema } from '../lib/promptCasePlan';

const router: IRouter = Router();
router.use(privateAccess);
const path = z.object({ promptId: z.string().uuid() });
const body = z.object({ recordVersion: z.string().datetime(), expectedVersion: z.string().uuid().nullable(), cases: promptCaseListSchema }).strict();
async function owned(uid: string, id: string, store: Store = db) {
  const [row] = await store.select().from(workRecords).where(and(eq(workRecords.userId, uid), eq(workRecords.id, id)));
  if (!row) fail(404, 'NOT_FOUND');
  if (row.kind !== 'prompt') fail(400, 'INVALID_AI_RECORD');
  return row;
}
router.get('/prompts/:promptId/cases', async (req, res) => {
  const { promptId } = path.parse(req.params);
  const row = await owned(userId(req), promptId);
  const plan = row.payload.promptTestPlan === undefined ? { version: null, cases: [] } : promptCasePlanSchema.parse(row.payload.promptTestPlan);
  res.json({ ...plan, recordVersion: row.updatedAt.toISOString() });
});
router.put('/prompts/:promptId/cases', async (req, res) => {
  const { promptId } = path.parse(req.params), input = body.parse(req.body), uid = userId(req);
  const result = await db.transaction(async tx => {
    await userLock(tx, uid);
    const row = await owned(uid, promptId, tx);
    assertAiRecordVersion(row.updatedAt.toISOString(), input.recordVersion);
    const old = row.payload.promptTestPlan === undefined ? null : promptCasePlanSchema.parse(row.payload.promptTestPlan);
    if ((old?.version ?? null) !== input.expectedVersion) fail(409, 'PROMPT_CASE_PLAN_CHANGED');
    const plan = { version: randomUUID(), cases: input.cases };
    await tx.update(workRecords).set({ payload: sql`jsonb_set(${workRecords.payload}, '{promptTestPlan}', ${JSON.stringify(plan)}::jsonb, true)` })
      .where(and(eq(workRecords.userId, uid), eq(workRecords.id, promptId)));
    return { ...plan, recordVersion: row.updatedAt.toISOString() };
  });
  res.json(result);
});
export default router;
