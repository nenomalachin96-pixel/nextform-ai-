/** Optimistic revision check before any model usage is reserved or dispatched. */
export function assertAiRecordVersion(actual: string, expected: string | undefined): void {
  if (expected === undefined) return; // Preserve existing API clients without this optional header.
  if (!expected || expected.length > 64 || !Number.isFinite(Date.parse(expected))) {
    throw Object.assign(new Error('INVALID_AI_RECORD_VERSION'), { code: 'INVALID_AI_RECORD_VERSION', status: 400 });
  }
  if (expected !== actual) {
    throw Object.assign(new Error('AI_RECORD_CHANGED'), { code: 'AI_RECORD_CHANGED', status: 409 });
  }
}
