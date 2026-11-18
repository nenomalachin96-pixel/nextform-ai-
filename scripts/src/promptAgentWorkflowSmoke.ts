import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

export async function runPromptAgentWorkflowSmoke(page: Page, origin: string, company: { id: string; title: string }, suffix: string, mark: (step: string) => void) {
  const settingsPattern = '**/api/settings';
  const aiPattern = '**/api/ai/run';
  const calls: Array<{ version: string | undefined; history: unknown[] }> = [];
  await page.route(settingsPattern, async (route) => {
    if (route.request().method() !== 'GET') { await route.continue(); return; }
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), configured: true, providerMode: 'development_mock' } });
  });
  await page.route(aiPattern, async (route) => {
    calls.push({ version: route.request().headers()['x-nextform-record-version'], history: route.request().postDataJSON().history });
    await route.fulfill({ json: { content: 'SYNTHETIC_PROMPT_TEST_REPLY', inputTokens: 8, outputTokens: 4 } });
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
    await page.getByTestId('input-constraints').fill('Proporre appuntamenti senza inviarli.');
    await page.getByTestId('button-compose').click();
    const initialContent = await page.getByTestId('input-content').inputValue();
    assert.match(initialContent, /Qualificare richieste commerciali/);
    const createdResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/records'
      && response.request().method() === 'POST' && response.request().postDataJSON()?.kind === 'prompt');
    await page.getByTestId('button-save').click();
    const created = await createdResponse;
    assert.equal(created.status(), 201);
    const prompt = await created.json() as { id: string; updatedAt: string };
    await page.getByTestId('text-test-version').waitFor();
    await page.getByTestId('input-chat').fill('Primo caso sintetico');
    await page.getByTestId('button-send-chat').click();
    await page.getByTestId('list-chat').getByText('SYNTHETIC_PROMPT_TEST_REPLY').waitFor();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].version, prompt.updatedAt);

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
    await page.unroute(settingsPattern);
    await page.unroute(aiPattern);
  }
}
