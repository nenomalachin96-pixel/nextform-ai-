import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { promptForm } from '../../nextform-ai/src/lib/prompt-agent-workflow';
import { applyRoleTemplate, businessRoles, evaluateLiteralChecks, parsePromptCaseFile, roleTemplate } from '../../nextform-ai/src/lib/prompt-workbench';

test('bilingual role templates preserve user instructions, company and brief; add no permissions', () => {
  for (const language of ['it', 'es'] as const) for (const role of businessRoles) {
    const existing = promptForm({ title: 'Custom', content: 'My exact instructions', objective: 'My goal', context: 'Private company context', clientId: randomUUID(), constraints: 'My restrictions' });
    const filled = applyRoleTemplate(existing, role, language);
    for (const key of ['title', 'content', 'objective', 'context', 'clientId', 'constraints'] as const) assert.equal(filled[key], existing[key]);
    assert.ok(filled.audience && filled.format && filled.tone);
    assert.equal('allowedActions' in filled, false);
    const generated = applyRoleTemplate(promptForm({ context: 'Company facts' }), role, language);
    assert.match(generated.content, /Company facts/);
    assert.ok(generated.content.includes(roleTemplate(role, language).objective));
    const cases = roleTemplate(role, language).cases.map(seed => ({ ...seed, id: randomUUID() }));
    assert.deepEqual(parsePromptCaseFile({ schemaVersion: 1, cases }), cases);
  }
});
test('literal checks normalize Unicode/case/spacing without semantic claims or empty-response passes', () => {
  assert.equal(evaluateLiteralChecks('ＣＩＡＯ   mondo', { required: ['ciao mondo'], forbidden: ['password'] }).status, 'matched');
  assert.equal(evaluateLiteralChecks('ciao password', { required: ['ciao'], forbidden: ['password'] }).status, 'mismatch');
  assert.equal(evaluateLiteralChecks('', { required: [], forbidden: ['password'] }).status, 'no_response');
  assert.equal(evaluateLiteralChecks('answer', { required: [' '], forbidden: [] }).status, 'mismatch');
  assert.equal(evaluateLiteralChecks('answer', { required: [], forbidden: [] }).status, 'not_configured');
});
test('case import/export roundtrip is bounded and rejects duplicates and injected fields', () => {
  const item = { id: randomUUID(), name: 'Case', message: 'Ask', expectation: 'Review manually', required: [], forbidden: [] };
  const file = { schemaVersion: 1, cases: [item] };
  assert.deepEqual(parsePromptCaseFile(JSON.parse(JSON.stringify(file))), [item]);
  for (const invalid of [null, [], { ...file, schemaVersion: 2 }, { ...file, key: 'injected' },
    { ...file, cases: [{ ...item, allowedActions: ['email.send'] }] },
    { ...file, cases: [item, { ...item, id: randomUUID(), name: 'ＣＡＳＥ' }] },
    { ...file, cases: [{ ...item, required: [''] }] },
    { ...file, cases: [{ ...item, message: 'x'.repeat(8001) }] },
    { ...file, cases: Array.from({ length: 17 }, (_, n) => ({ ...item, id: randomUUID(), name: String(n) })) },
    { ...file, cases: Array.from({ length: 7 }, (_, n) => ({ ...item, id: randomUUID(), name: String(n), message: 'x'.repeat(7999) })) },
  ]) assert.throws(() => parsePromptCaseFile(invalid), /INVALID_PROMPT_CASE_FILE/);
});
