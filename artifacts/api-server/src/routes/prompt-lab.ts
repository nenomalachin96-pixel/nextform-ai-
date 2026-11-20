import { Router, type IRouter } from 'express';
import { z } from 'zod';
import { privateAccess, userId } from '../middlewares/privateAccess';
import { record, settings, fail } from '../lib/workspace';
import { providerMode, runMetered } from '../lib/aiProvider';
import { getAiModel } from '../lib/aiModels';
import { suggestPromptDraft } from '../lib/promptSuggestions';

const body = z.object({
  objective: z.string().trim().min(3).max(10_000),
  title: z.string().max(200).optional(),
  context: z.string().max(30_000).optional(),
  audience: z.string().max(5_000).optional(),
  tone: z.string().max(2_000).optional(),
  constraints: z.string().max(10_000).optional(),
  format: z.string().max(2_000).optional(),
  clientId: z.string().uuid().optional(),
  language: z.enum(['it', 'es']),
}).strict();

const router: IRouter = Router();
router.use(privateAccess);
router.post('/prompts/suggest', async (req, res) => {
  const input = body.parse(req.body);
  const uid = userId(req);
  const config = await settings(uid);
  const model = getAiModel(config.model);
  if (!model) fail(400, 'OPENAI_MODEL_UNAVAILABLE');
  const result = await suggestPromptDraft(uid, input, {
    company: record,
    complete: (owner, messages) => runMetered(owner, config.model, Math.min(config.maxTokens, 2048), messages, {
      provider: 'openai', tokenParameter: model.tokenParameter, timeoutMs: 20_000,
    }),
  });
  res.json({ ...result, requestedModel: config.model, providerMode: providerMode() });
});
export default router;
