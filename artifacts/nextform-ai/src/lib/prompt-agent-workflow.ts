import type { WorkRecord } from '@workspace/api-client-react';

export const PROMPT_FIELDS = ['title', 'objective', 'context', 'audience', 'tone', 'constraints', 'format', 'content', 'clientId'] as const;
export type PromptForm = Record<(typeof PROMPT_FIELDS)[number], string>;

export function promptForm(record?: Partial<WorkRecord> | null): PromptForm {
  return Object.fromEntries(PROMPT_FIELDS.map((key) => [key, record?.[key] ?? ''])) as PromptForm;
}

export function promptHasChanges(form: PromptForm, saved?: Partial<WorkRecord> | null): boolean {
  const original = promptForm(saved);
  return PROMPT_FIELDS.some((key) => form[key] !== original[key]);
}

// Only identifiers and the expected revision travel in the URL, never prompt/company text.
export function agentFromPromptUrl(prompt: Pick<WorkRecord, 'id' | 'updatedAt'>): string {
  const query = new URLSearchParams({ fromPrompt: prompt.id, promptVersion: prompt.updatedAt });
  return `/agents?${query}`;
}

export function promptCanSeedAgent(record: WorkRecord, expectedVersion: string): boolean {
  return record.kind === 'prompt' && !!record.content?.trim() && !!expectedVersion && record.updatedAt === expectedVersion;
}
