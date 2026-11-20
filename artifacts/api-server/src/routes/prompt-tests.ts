import { Router, type IRouter, type ErrorRequestHandler } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, promptTestRuns } from '@workspace/db';
import { privateAccess, userId } from '../middlewares/privateAccess';
import { record, settings, userLock, fail } from '../lib/workspace';
import { assertAiRecordVersion } from '../lib/aiRecordVersion';
import { providerMode, runMetered } from '../lib/aiProvider';
import { getAiModel } from '../lib/aiModels';
import { executePromptTest } from '../lib/promptTests';

const router: IRouter = Router();
router.use(privateAccess);
const params = z.object({ promptId: z.string().uuid() });
const inputSchema = z.object({
  requestId: z.string().uuid(), recordVersion: z.string().datetime(), message: z.string().trim().min(1).max(10000),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(20000) }).strict()).max(20).default([]),
}).strict();
async function ownedPrompt(uid: string, id: string) {
  const saved = await record(uid, id);
  if (saved.kind !== 'prompt') fail(400, 'INVALID_AI_RECORD');
  return saved;
}
router.post('/prompts/:promptId/tests', async (req, res) => {
  const { promptId } = params.parse(req.params), input = inputSchema.parse(req.body), uid = userId(req);
  // No settings/model access before the owned prompt has been verified.
  await ownedPrompt(uid, promptId);
  const where = and(eq(promptTestRuns.userId, uid), eq(promptTestRuns.id, input.requestId));
  const result = await executePromptTest(promptId, input, {
    reserve: requestHash => db.transaction(async tx => {
      await userLock(tx, uid);
      const saved = await record(uid, promptId, tx);
      if (saved.kind !== 'prompt') fail(400, 'INVALID_AI_RECORD');
      const [previous] = await tx.select().from(promptTestRuns).where(where);
      if (previous) return { fresh: false, run: previous };
      assertAiRecordVersion(saved.updatedAt, input.recordVersion);
      if (!saved.content?.trim()) fail(400, 'PROMPT_CONTENT_REQUIRED');
      if ([saved.content, input.message, ...input.history.map(m => m.content)].reduce((n, text) => n + text.length, 0) > 48000) fail(400, 'AI_INPUT_LIMIT');
      const config = await settings(uid, tx);
      if (!getAiModel(config.model)) fail(400, 'OPENAI_MODEL_UNAVAILABLE');
      const [run] = await tx.insert(promptTestRuns).values({
        userId: uid, id: input.requestId, promptId, recordVersion: saved.updatedAt, requestHash,
        promptTitle: saved.title, promptContent: saved.content, message: input.message, history: input.history,
        requestedModel: config.model, maxTokens: config.maxTokens, providerMode: providerMode(), status: 'pending',
      }).returning();
      return { fresh: true, run };
    }),
    complete: snapshot => runMetered(uid, snapshot.requestedModel, snapshot.maxTokens, [
      { role: 'system', content: snapshot.promptContent }, ...snapshot.history, { role: 'user', content: snapshot.message },
    ], { provider: 'openai', tokenParameter: getAiModel(snapshot.requestedModel)!.tokenParameter }),
    finish: async result => (await db.update(promptTestRuns).set({ ...result, status: 'success', completedAt: new Date() }).where(where).returning({ id: promptTestRuns.id })).length === 1,
    failed: async () => { await db.update(promptTestRuns).set({ status: 'error', errorCode: 'PROMPT_TEST_FAILED', completedAt: new Date() }).where(where); },
  });
  res.json(result);
});
router.get('/prompts/:promptId/tests', async (req, res) => {
  const { promptId } = params.parse(req.params), uid = userId(req);
  const { offset } = z.object({ offset: z.coerce.number().int().min(0).max(100000).default(0) }).parse(req.query);
  await ownedPrompt(uid, promptId);
  const rows = await db.select({
    id: promptTestRuns.id, recordVersion: promptTestRuns.recordVersion, createdAt: promptTestRuns.createdAt,
    status: promptTestRuns.status, requestedModel: promptTestRuns.requestedModel, providerMode: promptTestRuns.providerMode,
    inputTokens: promptTestRuns.inputTokens, outputTokens: promptTestRuns.outputTokens,
    message: sql<string>`left(${promptTestRuns.message}, 160)`,
  }).from(promptTestRuns).where(and(eq(promptTestRuns.userId, uid), eq(promptTestRuns.promptId, promptId)))
    .orderBy(desc(promptTestRuns.createdAt), desc(promptTestRuns.id)).limit(21).offset(offset);
  res.json({ items: rows.slice(0, 20), nextOffset: rows.length > 20 ? offset + 20 : null });
});
router.get('/prompts/:promptId/tests/:testId', async (req, res) => {
  const { promptId, testId } = params.extend({ testId: z.string().uuid() }).parse(req.params), uid = userId(req);
  await ownedPrompt(uid, promptId);
  const [run] = await db.select().from(promptTestRuns).where(and(eq(promptTestRuns.userId, uid), eq(promptTestRuns.promptId, promptId), eq(promptTestRuns.id, testId)));
  if (!run) fail(404, 'NOT_FOUND');
  const { userId: _uid, requestHash: _hash, ...detail } = run;
  res.json(detail);
});
const historyErrors: ErrorRequestHandler = (error, _req, _res, next) => {
  const code = error?.code ?? error?.cause?.code;
  if (code === '42P01') {
    next(Object.assign(new Error('PROMPT_TEST_HISTORY_UNAVAILABLE'), { code: 'PROMPT_TEST_HISTORY_UNAVAILABLE', status: 503 }));
  } else next(error);
};
router.use(historyErrors);
export default router;
