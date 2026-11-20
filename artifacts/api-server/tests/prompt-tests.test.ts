import assert from 'node:assert/strict';
import { executePromptTest, promptTestRequestHash, type PromptTestReservation } from '../src/lib/promptTests.ts';

const input = { requestId: 'synthetic-request', recordVersion: '2026-11-20T10:00:00.000Z', message: 'Test', history: [] };
const result = { content: 'Synthetic response', inputTokens: 4, outputTokens: 2 };
const snapshot: PromptTestReservation = { id: input.requestId, promptId: 'synthetic-prompt', recordVersion: input.recordVersion,
  promptTitle: 'Synthetic', promptContent: 'Original instructions', message: input.message, history: [], requestedModel: 'fixture-model',
  providerMode: 'development_mock', maxTokens: 16, requestHash: promptTestRequestHash('synthetic-prompt', input),
  status: 'pending', content: null, inputTokens: null, outputTokens: null };
let calls = 0, saved = 0, failed = 0;
const deps = {
  reserve: async () => ({ fresh: true, run: snapshot }),
  complete: async () => { calls++; return result; },
  finish: async () => { saved++; return true; },
  failed: async () => { failed++; },
};
assert.equal((await executePromptTest(snapshot.promptId, input, deps)).historySaved, true);
assert.equal(calls, 1); assert.equal(saved, 1);
const replay = await executePromptTest(snapshot.promptId, input, { ...deps,
  reserve: async () => ({ fresh: false, run: { ...snapshot, ...result, status: 'success' } }),
});
assert.equal(replay.replayed, true); assert.equal(calls, 1);
for (const status of ['pending', 'error'] as const) {
  await assert.rejects(() => executePromptTest(snapshot.promptId, input, { ...deps,
    reserve: async () => ({ fresh: false, run: { ...snapshot, status } }),
  }), { code: status === 'pending' ? 'PROMPT_TEST_PENDING' : 'PROMPT_TEST_ALREADY_ATTEMPTED' });
}
await assert.rejects(() => executePromptTest(snapshot.promptId, { ...input, message: 'Changed' }, deps), { code: 'PROMPT_TEST_REQUEST_CONFLICT' });
await assert.rejects(() => executePromptTest(snapshot.promptId, input, { ...deps,
  reserve: async () => { throw Object.assign(new Error('NOT_FOUND'), { code: 'NOT_FOUND' }); },
}), { code: 'NOT_FOUND' });
assert.equal(calls, 1, 'ownership, conflict and consumed claims never dispatch');
const unsaved = await executePromptTest(snapshot.promptId, input, { ...deps, finish: async () => { throw new Error('Synthetic persistence outage'); } });
assert.equal(unsaved.content, result.content); assert.equal(unsaved.historySaved, false); assert.equal(calls, 2);
await assert.rejects(() => executePromptTest(snapshot.promptId, input, { ...deps,
  complete: async () => { calls++; throw new Error('Synthetic provider failure'); },
}), /Synthetic provider failure/);
assert.equal(calls, 3); assert.equal(failed, 1);
for (const invalid of [{ ...result, content: '' }, { ...result, inputTokens: -1 }, { ...result, outputTokens: 1.5 }]) {
  await assert.rejects(() => executePromptTest(snapshot.promptId, input, { ...deps, complete: async () => invalid }), { code: 'OPENAI_INVALID_RESPONSE' });
}
console.log('PASS: immutable prompt test snapshot, idempotent replay, pending/error/conflict rejection, validation and response preservation without provider retry');
