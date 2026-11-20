import { createHash } from 'node:crypto';

export type TestMessage = { role: 'user' | 'assistant'; content: string };
export type PromptTestInput = { requestId: string; recordVersion: string; message: string; history: TestMessage[] };
export type PromptTestResult = { content: string; inputTokens: number; outputTokens: number };
export type PromptTestSnapshot = {
  id: string; promptId: string; recordVersion: string; promptTitle: string; promptContent: string;
  message: string; history: TestMessage[]; requestedModel: string; maxTokens: number; providerMode: string;
};
export type PromptTestReservation = PromptTestSnapshot & {
  status: 'pending' | 'success' | 'error'; requestHash: string;
  content: string | null; inputTokens: number | null; outputTokens: number | null;
};
const failure = (code: string) => Object.assign(new Error(code), { code, status: 409 });

export function promptTestRequestHash(promptId: string, input: PromptTestInput) {
  return createHash('sha256').update(JSON.stringify([promptId, input.recordVersion, input.message, input.history])).digest('hex');
}

// reserve() must atomically verify ownership/revision and claim the request ID before completion.
// A pending or failed claim is never dispatched again, including after a process restart.
export async function executePromptTest(promptId: string, input: PromptTestInput, deps: {
  reserve: (requestHash: string) => Promise<{ fresh: boolean; run: PromptTestReservation }>;
  complete: (snapshot: PromptTestSnapshot) => Promise<PromptTestResult>;
  finish: (result: PromptTestResult) => Promise<boolean>;
  failed: () => Promise<void>;
}) {
  const requestHash = promptTestRequestHash(promptId, input);
  const { fresh, run } = await deps.reserve(requestHash);
  if (run.requestHash !== requestHash || run.promptId !== promptId) throw failure('PROMPT_TEST_REQUEST_CONFLICT');
  if (!fresh) {
    if (run.status !== 'success' || run.content === null || run.inputTokens === null || run.outputTokens === null) {
      throw failure(run.status === 'pending' ? 'PROMPT_TEST_PENDING' : 'PROMPT_TEST_ALREADY_ATTEMPTED');
    }
    return { id: run.id, content: run.content, inputTokens: run.inputTokens, outputTokens: run.outputTokens,
      requestedModel: run.requestedModel, providerMode: run.providerMode, historySaved: true, replayed: true };
  }
  let result: PromptTestResult;
  try {
    result = await deps.complete(run);
    if (!result || typeof result.content !== 'string' || !result.content.trim() || result.content.length > 60000 ||
      !Number.isSafeInteger(result.inputTokens) || result.inputTokens < 0 || !Number.isSafeInteger(result.outputTokens) || result.outputTokens < 0) {
      throw Object.assign(new Error('OPENAI_INVALID_RESPONSE'), { code: 'OPENAI_INVALID_RESPONSE', status: 502 });
    }
  } catch (error) {
    // The stored error is deliberately generic: no provider body, key or stack is persisted.
    await deps.failed().catch(() => undefined);
    throw error;
  }
  // Preserve a received answer if persistence fails. Never repeat a paid completion to save it.
  const historySaved = await deps.finish(result).catch(() => false);
  return { ...result, id: run.id, requestedModel: run.requestedModel, providerMode: run.providerMode, historySaved, replayed: false };
}
