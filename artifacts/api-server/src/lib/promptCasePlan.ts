import { z } from 'zod';

export const promptCaseSchema = z.object({
  id: z.string().uuid(), name: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(8000), expectation: z.string().trim().min(1).max(2000),
  required: z.array(z.string().trim().min(1).max(120)).max(10),
  forbidden: z.array(z.string().trim().min(1).max(120)).max(10),
}).strict();
export const promptCaseListSchema = z.array(promptCaseSchema).max(16).superRefine((cases, ctx) => {
  if (new Set(cases.map(item => item.id)).size !== cases.length) ctx.addIssue({ code: 'custom', message: 'Duplicate case identifiers' });
  if (new Set(cases.map(item => item.name.normalize('NFKC').toLowerCase())).size !== cases.length) ctx.addIssue({ code: 'custom', message: 'Duplicate case names' });
  if (JSON.stringify(cases).length > 48000) ctx.addIssue({ code: 'custom', message: 'Case plan too large' });
});
export const promptCasePlanSchema = z.object({ version: z.string().uuid(), cases: promptCaseListSchema }).strict();

// Private evaluation material is fetched through its own route, never through record lists.
// The legacy partial JSON record backup does not contain this field; standalone case export does.
export function preservePromptCasePlan(data: Record<string, unknown>, previous?: Record<string, unknown>) {
  if (data.kind !== 'prompt' || previous?.promptTestPlan === undefined) return data;
  return { ...data, promptTestPlan: promptCasePlanSchema.parse(previous.promptTestPlan) };
}
