import assert from 'node:assert/strict';
import { duplicateRecordIdFromError, findDuplicateOpportunity, findDuplicatePrompt, normalizeQuickDuplicateKey } from '../src/lib/quick-action-matching';

const records = [
  { id: 'opp-1', kind: 'opportunity', title: 'North Star', contact: 'Ada Lovelace' },
  { id: 'opp-2', kind: 'opportunity', title: 'North Star', contact: 'Grace Hopper' },
  { id: 'prompt-1', kind: 'prompt', title: 'Email follow-up' },
] as const;

assert.equal(normalizeQuickDuplicateKey('  Áncora   IA '), 'áncora ia');
assert.equal(findDuplicateOpportunity(records, ' north   star ', 'ADA LOVELACE')?.id, 'opp-1');
assert.equal(findDuplicateOpportunity(records, 'North Star', 'Alan Turing'), null);
assert.equal(findDuplicatePrompt(records, ' EMAIL FOLLOW-UP ')?.id, 'prompt-1');
assert.equal(findDuplicatePrompt(records, 'Email sequence'), null);
assert.equal(duplicateRecordIdFromError({ data: { error: 'DUPLICATE', existingRecordId: 'prompt-1' } }), 'prompt-1');
assert.equal(duplicateRecordIdFromError({ data: { error: 'SERVER_ERROR', existingRecordId: 'prompt-1' } }), null);
assert.equal(duplicateRecordIdFromError(new Error('DUPLICATE')), null);

console.log('PASS: quick-create duplicate matching is normalized and scoped by record type/contact');
