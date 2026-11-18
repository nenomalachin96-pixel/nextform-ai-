import assert from 'node:assert/strict';
import { agentFromPromptUrl, promptCanSeedAgent, promptForm, promptHasChanges } from '../src/lib/prompt-agent-workflow.ts';
import type { WorkRecord } from '@workspace/api-client-react';

const saved = { id: 'prompt-a', kind: 'prompt', title: 'Commerciale', content: 'Istruzioni salvate',
  context: 'Contesto riservato', clientId: 'company-a', updatedAt: '2026-11-18T12:00:00.000Z',
  createdAt: '2026-11-18T11:00:00.000Z' } as WorkRecord;
assert.equal(promptHasChanges(promptForm(saved), saved), false);
for (const field of ['content', 'context', 'constraints', 'clientId', 'title'] as const) {
  const form = promptForm(saved);
  form[field] += ' cambiato';
  assert.equal(promptHasChanges(form, saved), true, `${field} edits must stop a saved-version test`);
}
assert.equal(promptHasChanges(promptForm(), null), false);
assert.equal(promptHasChanges({ ...promptForm(), objective: 'Qualificare contatti' }, null), true);
const url = new URL(agentFromPromptUrl(saved), 'https://app.example.test');
assert.equal(url.searchParams.get('fromPrompt'), saved.id);
assert.equal(url.searchParams.get('promptVersion'), saved.updatedAt);
assert.equal(url.href.includes('riservato'), false, 'company content must not enter URLs/history');
assert.equal(promptCanSeedAgent(saved, saved.updatedAt), true);
assert.equal(promptCanSeedAgent(saved, '2026-11-18T11:00:00.000Z'), false, 'stale handoffs must be rejected');
assert.equal(promptCanSeedAgent({ ...saved, kind: 'agent' }, saved.updatedAt), false);
assert.equal(promptCanSeedAgent({ ...saved, content: '   ' }, saved.updatedAt), false);
assert.equal(promptCanSeedAgent(saved, ''), false);
console.log('PASS: draft changes, exact source revision, non-prompt/empty rejection and private-text-free handoff');
