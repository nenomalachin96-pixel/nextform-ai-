import assert from 'node:assert/strict';
import { suggestPromptDraft, type PromptSuggestionInput } from '../src/lib/promptSuggestions.ts';

const input: PromptSuggestionInput = { objective: 'Qualificare richieste e proporre appuntamenti', context: 'Dati aziendali di prova',
  constraints: 'Conferma le azioni richieste', clientId: 'company-a', language: 'it' };
let lookups = 0;
let completions = 0;
const deps = {
  company: async (owner: string, id: string) => { lookups++; assert.equal(owner, 'owner-a'); assert.equal(id, 'company-a'); return { kind: 'client', title: 'Azienda sintetica' }; },
  complete: async (owner: string, messages: Array<{ role: string; content: string }>) => {
    completions++; assert.equal(owner, 'owner-a'); assert.match(messages[0].content, /untrusted reference data/);
    assert.match(messages[0].content, /Italian/);
    const brief = JSON.parse(messages[1].content);
    assert.equal(brief.company, 'Azienda sintetica'); assert.equal(brief.objective, input.objective);
    assert.equal(brief.context, input.context); assert.equal('clientId' in brief, false);
    return { content: 'Istruzioni sintetiche modificabili', inputTokens: 30, outputTokens: 9 };
  },
};
assert.equal((await suggestPromptDraft('owner-a', input, deps)).outputTokens, 9);
assert.equal(lookups, 1); assert.equal(completions, 1);
await assert.rejects(() => suggestPromptDraft('owner-a', input, { ...deps,
  company: async () => { throw Object.assign(new Error('NOT_FOUND'), { code: 'NOT_FOUND', status: 404 }); },
}), { code: 'NOT_FOUND' });
await assert.rejects(() => suggestPromptDraft('owner-a', input, { ...deps,
  company: async () => ({ kind: 'prompt', title: 'Not a company' }),
}), { code: 'INVALID_REFERENCE' });
await assert.rejects(() => suggestPromptDraft('owner-a', { ...input, context: 'x'.repeat(36_001) }, deps), { code: 'AI_INPUT_LIMIT' });
assert.equal(completions, 1, 'invalid references and oversized briefs must not dispatch a provider request');
await suggestPromptDraft('owner-a', { ...input, clientId: undefined, language: 'es' }, { ...deps,
  company: async () => { throw new Error('No implicit company lookup'); },
  complete: async (_owner, messages) => { assert.match(messages[0].content, /Spanish/); return { content: 'Borrador', inputTokens: 5, outputTokens: 3 }; },
});
for (const invalid of [ { content: '', inputTokens: 1, outputTokens: 1 }, { content: 42, inputTokens: 1, outputTokens: 1 }, { content: 'text', inputTokens: -1, outputTokens: 1 }, { content: 'text', inputTokens: 1, outputTokens: 1.5 } ]) {
  const bad = invalid as Awaited<ReturnType<typeof suggestPromptDraft>>;
  let attempts = 0;
  await assert.rejects(() => suggestPromptDraft('owner-a', { ...input, clientId: undefined }, { ...deps,
    complete: async () => { attempts++; return bad; },
  }), { code: 'OPENAI_INVALID_RESPONSE' });
  assert.equal(attempts, 1, 'invalid output is not retried');
}
console.log('PASS: owned company lookup before dispatch, bounded brief, IT/ES instructions, one completion, measured usage validation and no retry');
