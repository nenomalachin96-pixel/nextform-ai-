import assert from 'node:assert/strict';
import { assertAiRecordVersion } from '../src/lib/aiRecordVersion.ts';

const version = '2026-11-18T12:00:00.000Z';
assert.doesNotThrow(() => assertAiRecordVersion(version, version));
assert.doesNotThrow(() => assertAiRecordVersion(version, undefined), 'older clients retain their contract');
for (const invalid of ['', 'not-a-date', 'x'.repeat(65)]) {
  assert.throws(() => assertAiRecordVersion(version, invalid), { code: 'INVALID_AI_RECORD_VERSION', status: 400 });
}
assert.throws(() => assertAiRecordVersion(version, '2026-11-18T11:59:59.999Z'), { code: 'AI_RECORD_CHANGED', status: 409 });
assert.throws(() => assertAiRecordVersion(version, '2026-11-18T12:00:00Z'), { code: 'AI_RECORD_CHANGED' }, 'compare exact server revision, not equivalent display times');
console.log('PASS: matching revisions and legacy clients accepted; invalid/stale revisions blocked');
