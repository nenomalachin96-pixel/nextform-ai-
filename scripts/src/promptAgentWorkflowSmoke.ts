import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Page, Route } from 'playwright-core';

export async function runPromptAgentWorkflowSmoke(page: Page, origin: string, company: { id: string; title: string }, suffix: string, mark: (step: string) => void) {
  const settingsPattern = '**/api/settings';
  const aiPattern = '**/api/prompts/*/tests*';
  const detailPattern = '**/api/prompts/*/tests/*';
  const suggestionPattern = '**/api/prompts/suggest';
  let suggestions = 0;
  const calls: Array<{ version: string | undefined; history: unknown[] }> = [];
  const savedTests: Array<Record<string, unknown>> = [];
  let testedContent = '';
  let historyAvailable = true;
  let closing = false;
  const pendingRoutes = new Set<Promise<void>>();
  const interceptors: Array<{ pattern: string; handler: (route: Route) => Promise<void> }> = [];
  const intercept = async (pattern: string, body: (route: Route) => Promise<void>) => {
    const handler = (route: Route) => {
      if (closing) return route.continue();
      const task = Promise.resolve().then(() => body(route));
      pendingRoutes.add(task);
      return task.finally(() => pendingRoutes.delete(task));
    };
    interceptors.push({ pattern, handler });
    await page.route(pattern, handler);
  };
  const settingsResponse = await page.request.get(`${origin}/api/settings`);
  assert.equal(settingsResponse.status(), 200);
  const syntheticSettings = { ...await settingsResponse.json(), configured: true, providerMode: 'development_mock' };
  await intercept(settingsPattern, async (route) => {
    if (route.request().method() !== 'GET') { await route.continue(); return; }
    await route.fulfill({ json: syntheticSettings });
  });
  await intercept(aiPattern, async (route) => {
    if (route.request().method() === 'GET') {
      if (!historyAvailable) { await route.fulfill({ status: 503, json: { error: 'PROMPT_TEST_HISTORY_UNAVAILABLE' } }); return; }
      await route.fulfill({ json: { items: savedTests, nextOffset: null } }); return;
    }
    const body = route.request().postDataJSON();
    calls.push({ version: body.recordVersion, history: body.history });
    savedTests.unshift({ id: body.requestId, recordVersion: body.recordVersion, message: body.message, history: body.history,
      promptTitle: 'Synthetic fixture', promptContent: testedContent, status: 'success', createdAt: new Date().toISOString(),
      content: 'SYNTHETIC_PROMPT_TEST_REPLY', inputTokens: 8, outputTokens: 4, requestedModel: 'synthetic-model', providerMode: 'development_mock' });
    await route.fulfill({ json: { ...savedTests[0], historySaved: true, replayed: false } });
  });
  await intercept(detailPattern, async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    await route.fulfill({ json: savedTests.find(item => item.id === id) });
  });
  await intercept(suggestionPattern, async (route) => {
    suggestions++;
    const brief = route.request().postDataJSON();
    assert.equal(brief.clientId, company.id);
    assert.equal(brief.objective, 'Qualificare richieste commerciali');
    await route.fulfill({ json: { content: `Qualificare richieste commerciali per ${company.title}. Proponi un appuntamento e rispetta i permessi.`, inputTokens: 45, outputTokens: 18, requestedModel: 'synthetic-test-model', providerMode: 'development_mock' } });
  });
  try {
    mark('prompt workflow: saved company context and exact-version simulated test');
    await page.goto(`${origin}/prompts`);
    await page.getByTestId('button-new-prompt').click();
    await page.getByTestId('input-title').fill(`Prompt workflow ${suffix}`);
    await page.getByTestId('select-prompt-company').click();
    await page.getByRole('option', { name: company.title, exact: true }).click();
    assert.match(await page.getByTestId('input-context').inputValue(), new RegExp(company.title));
    await page.getByTestId('input-objective').fill('Qualificare richieste commerciali');
    await page.getByTestId('button-role-sales').click();
    assert.equal(await page.getByTestId('input-objective').inputValue(), 'Qualificare richieste commerciali', 'role templates preserve existing goals');
    assert.match(await page.getByTestId('input-context').inputValue(), new RegExp(company.title));
    assert.equal(calls.length, 0, 'local template uses no model');
    await page.getByTestId('input-constraints').fill('Proporre appuntamenti senza inviarli.');
    await page.getByTestId('button-compose').click();
    const composedContent = await page.getByTestId('input-content').inputValue();
    await page.getByTestId('button-suggest-prompt').click();
    await page.getByTestId('panel-prompt-suggestion').waitFor();
    assert.equal(await page.getByTestId('input-content').inputValue(), composedContent, 'a suggestion must not overwrite existing instructions');
    assert.equal(suggestions, 1);
    await page.getByTestId('button-use-prompt-suggestion').click();
    const initialContent = await page.getByTestId('input-content').inputValue();
    testedContent = initialContent;
    assert.match(initialContent, /Qualificare richieste commerciali/);
    const createdResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/records'
      && response.request().method() === 'POST' && response.request().postDataJSON()?.kind === 'prompt');
    await page.getByTestId('button-save').click();
    const created = await createdResponse;
    assert.equal(created.status(), 201);
    const prompt = await created.json() as { id: string; updatedAt: string };
    const invalidSuggestion = await page.request.post(`${origin}/api/prompts/suggest`, { headers: { origin }, data: { objective: 'xx', language: 'it' } });
    assert.equal(invalidSuggestion.status(), 400, 'actual endpoint rejects an incomplete brief before model access');
    const wrongCompany = await page.request.post(`${origin}/api/prompts/suggest`, { headers: { origin }, data: { objective: 'Qualificare richieste', language: 'it', clientId: prompt.id } });
    assert.equal(wrongCompany.status(), 400, 'a prompt cannot be used as a company reference');
    assert.equal((await wrongCompany.json()).error, 'INVALID_REFERENCE');
    mark('prompt workflow: reusable cases save independently and prepare without sending');
    await page.getByTestId('toggle-prompt-cases').click();
    await page.getByTestId('button-add-role-cases').click();
    await page.getByTestId('input-case-required').fill('SYNTHETIC_PROMPT_TEST_REPLY');
    await page.getByTestId('input-case-forbidden').fill('password');
    const caseSavedResponse = page.waitForResponse(response => new URL(response.url()).pathname === `/api/prompts/${prompt.id}/cases` && response.request().method() === 'PUT');
    await page.getByTestId('button-save-prompt-cases').click();
    const caseSaved = await caseSavedResponse;
    assert.equal(caseSaved.status(), 200);
    assert.equal((await caseSaved.json()).recordVersion, prompt.updatedAt);
    await page.getByTestId('button-prepare-prompt-case').click();
    await page.getByTestId('text-prepared-case').waitFor();
    assert.ok((await page.getByTestId('input-chat').inputValue()).length > 10);
    assert.equal(calls.length, 0, 'prepare never auto-sends');
    const exportedFile = page.waitForEvent('download');
    await page.getByRole('button', { name: /Esporta casi|Exportar casos/, exact: true }).click();
    const exportPath = await (await exportedFile).path();
    assert.ok(exportPath);
    const exportedCases = JSON.parse(await readFile(exportPath, 'utf8'));
    assert.equal(exportedCases.cases.length, 3);
    page.once('dialog', dialog => dialog.accept());
    await page.getByTestId('input-case-file').setInputFiles({ name: 'synthetic-cases.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exportedCases)) });
    assert.equal(calls.length, 0, 'case import/export never calls a model');
    await page.getByTestId('text-test-version').waitFor();
    await page.getByTestId('input-chat').fill('Primo caso sintetico');
    await page.getByTestId('button-send-chat').click();
    await page.getByTestId('list-chat').getByText('SYNTHETIC_PROMPT_TEST_REPLY').waitFor();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].version, prompt.updatedAt);

    mark('prompt workflow: saved test details survive reopening without another completion');
    historyAvailable = false;
    await page.goto(`${origin}/prompts?open=${prompt.id}`);
    await page.getByTestId('text-test-version').waitFor();
    await page.getByTestId('text-test-blocked').getByText(/Storico non disponibile|Historial no disponible/).waitFor();
    assert.equal(await page.getByTestId('input-chat').isDisabled(), true, 'unavailable storage blocks a new paid test');
    historyAvailable = true;
    await page.getByRole('button', { name: /Ricarica elenco|Recargar lista/, exact: true }).click();
    await page.waitForFunction('document.querySelector(\'[data-testid="input-chat"]\')?.disabled === false');
    await page.getByTestId(`prompt-test-${savedTests[0].id}`).getByRole('button').click();
    await page.getByTestId('prompt-test-saved-answer').waitFor();
    assert.equal(await page.getByTestId('prompt-test-saved-answer').innerText(), 'SYNTHETIC_PROMPT_TEST_REPLY');
    assert.equal(calls.length, 1, 'reading saved results cannot generate another answer');

    mark('prompt workflow: compare saved answers with current literal criteria without another call');
    const caseResponse = await page.request.get(`${origin}/api/prompts/${prompt.id}/cases`);
    const savedCase = (await caseResponse.json()).cases[0];
    savedTests.push({ ...savedTests[0], id: crypto.randomUUID(), message: savedCase.message, history: [], createdAt: new Date(Date.now() - 2000).toISOString() });
    await page.getByTestId('button-refresh-prompt-tests').click();
    await page.getByTestId('select-test-comparison').click();
    await page.getByRole('option').last().click();
    await page.getByTestId('prompt-test-comparison-answer').waitFor();
    await page.getByTestId('text-comparison-input-warning').waitFor();
    await page.getByTestId('select-review-case').click();
    await page.getByRole('option', { name: savedCase.name, exact: true }).click();
    await page.getByTestId('panel-literal-review').first().waitFor();
    assert.match(await page.getByTestId('literal-check-0').first().innerText(), /✓/);
    assert.equal(calls.length, 1, 'comparison and criteria review use saved data only');
    await page.getByTestId('toggle-prompt-cases').click();
    await page.getByTestId('input-case-expectation').fill('Updated expectation');
    await page.getByTestId('button-new-prompt').click();
    await page.getByRole('button', { name: /Annulla|Cancelar/, exact: true }).click();
    assert.equal(await page.getByTestId('input-case-expectation').inputValue(), 'Updated expectation');
    await page.getByTestId('button-reload-prompt-cases').click();
    await page.getByRole('button', { name: /Ricarica|Recargar/, exact: true }).last().click();
    await page.getByTestId('text-cases-unsaved').waitFor({ state: 'hidden' });

    mark('prompt workflow: unsaved edits block testing and survive cancel');
    await page.getByTestId('input-content').fill(`${initialContent}\nVersione aggiornata.`);
    assert.equal(await page.getByTestId('input-chat').isDisabled(), true, 'unsaved instructions must never test the older record');
    await page.getByTestId('button-new-prompt').click();
    await page.getByRole('button', { name: /Annulla|Cancelar/, exact: true }).click();
    assert.match(await page.getByTestId('input-content').inputValue(), /Versione aggiornata/);
    const updatedResponse = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/records/${prompt.id}` && response.request().method() === 'PUT');
    await page.getByTestId('button-save').click();
    const updated = await updatedResponse;
    assert.equal(updated.status(), 200);
    const revision = await updated.json() as { updatedAt: string };
    await page.getByTestId('input-chat').waitFor({ state: 'visible' });
    await page.waitForFunction('document.querySelector(\'[data-testid="input-chat"]\')?.disabled === false');
    assert.equal(await page.getByTestId('list-chat').getByText('SYNTHETIC_PROMPT_TEST_REPLY').count(), 0, 'a new saved revision starts a separate test history');

    // Exercise the actual backend revision guard, without dispatching any model request.
    mark('prompt workflow: backend rejects a stale revision before model dispatch');
    const stale = await page.request.post(`${origin}/api/ai/run`, { headers: { origin, 'x-nextform-record-version': prompt.updatedAt }, data: { recordId: prompt.id, message: 'Must not reach a provider' } });
    assert.equal(stale.status(), 409);
    assert.equal((await stale.json()).error, 'AI_RECORD_CHANGED');
    const staleStored = await page.request.post(`${origin}/api/prompts/${prompt.id}/tests`, {
      headers: { origin }, data: { requestId: crypto.randomUUID(), recordVersion: prompt.updatedAt, message: 'Must not reach a provider', history: [] },
    });
    assert.equal(staleStored.status(), 409);
    assert.equal((await staleStored.json()).error, 'AI_RECORD_CHANGED');
    await page.getByTestId(`prompt-test-${savedTests[0].id}`).getByRole('button').click();
    assert.match(await page.getByTestId(`prompt-test-${savedTests[0].id}`).innerText(), /Versione precedente|Versión anterior/);
    assert.equal(calls.length, 1);

    mark('prompt workflow: draft agent reuses company and current instructions without permissions');
    await page.getByTestId('button-create-agent-from-prompt').click();
    await page.getByTestId('text-agent-from-prompt').waitFor();
    assert.match(await page.getByTestId('input-content').inputValue(), /Versione aggiornata/);
    assert.equal(await page.getByTestId('select-clientId').innerText(), company.title);
    const agentResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/records'
      && response.request().method() === 'POST' && response.request().postDataJSON()?.kind === 'agent');
    await page.getByTestId('button-save').click();
    const saved = await agentResponse;
    assert.equal(saved.status(), 201);
    const agent = await saved.json() as { clientId: string; content: string; allowedActions: string[] };
    assert.equal(agent.clientId, company.id);
    assert.match(agent.content, /Versione aggiornata/);
    assert.deepEqual(agent.allowedActions, [], 'creating from a prompt does not silently grant tool permissions');
    assert.equal(calls.length, 1, 'draft creation performs no model generation');
    await page.goto(`${origin}/agents?fromPrompt=${prompt.id}&promptVersion=${encodeURIComponent(prompt.updatedAt)}`);
    await page.getByTestId('text-prompt-seed-error').waitFor();
    assert.notEqual(prompt.updatedAt, revision.updatedAt);
    console.log('PASS: company context → prompt → exact-version mock test → edited version blocked → save resets history → server stale-version rejection → agent draft with no implicit permissions; stale handoff rejected');
  } finally {
    closing = true;
    try { await Promise.all([...pendingRoutes]); }
    finally { for (const { pattern, handler } of interceptors) await page.unroute(pattern, handler); }
  }
}
