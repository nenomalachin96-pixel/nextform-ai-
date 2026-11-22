import assert from "node:assert/strict";
import type { Page, Response } from "playwright-core";
import { runPromptAgentWorkflowSmoke } from './promptAgentWorkflowSmoke.js';

type BuilderMarkers = {
  clientContext: string;
  agentInstructions: string;
  agentContext: string;
};

export async function createAgentInBrowser(
  page: Page,
  origin: string,
  suffix: string,
  markers: BuilderMarkers,
  mark: (step: string) => void,
) {
  const recordResponse = (kind: string) => page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/records"
    && response.request().method() === "POST"
    && response.request().postDataJSON()?.kind === kind);
  const saved = async (response: Promise<Response>) => {
    const result = await response;
    assert.equal(result.status(), 201, "the UI creates a record in the disposable account");
    return await result.json() as { id: string; clientId?: string; allowedActions?: string[]; aiModel?: string };
  };
  const clientTitle = `OpenClaw browser client ${suffix}`;
  const agentTitle = `OpenClaw context browser agent ${suffix}`;

  mark("create the company through the authenticated UI");
  await page.goto(`${origin}/clients`);
  await page.getByTestId("button-new-client").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("input-title").fill(clientTitle);
  await dialog.getByTestId("input-content").fill(markers.clientContext);
  const clientCreated = recordResponse("client");
  await dialog.getByTestId("button-save").click();
  const client = await saved(clientCreated);
  await dialog.waitFor({ state: "hidden" });

  mark("create an agent linked to the company with one explicit permission");
  await page.goto(`${origin}/agents`);
  await page.getByTestId("button-new-agent").click();
  await page.getByTestId("input-title").fill(agentTitle);
  await page.getByTestId("select-clientId").click();
  await page.getByRole("option", { name: clientTitle, exact: true }).click();
  assert.match(await page.getByTestId('input-context').inputValue(), new RegExp(clientTitle));
  await page.getByTestId('button-role-sales').click();
  assert.ok((await page.getByTestId('input-content').inputValue()).length > 100);
  await page.getByTestId("input-content").fill(`${markers.agentInstructions} initial version`);
  await page.getByTestId("input-context").fill(markers.agentContext);
  await page.getByTestId("input-constraints").fill("Use only the authorized company context.");
  await page.locator("summary").filter({ hasText: /Impostazioni avanzate|Configuración avanzada/ }).click();
  await page.getByTestId("select-ai-model").selectOption("gpt-6-luna");
  await page.locator("summary").filter({ hasText: /Permessi e strumenti|Permisos y herramientas/ }).click();
  await page.getByTestId("checkbox-agent-action-crm.opportunity.create").waitFor();
  assert.equal(await page.locator('input[data-testid^="checkbox-agent-action-"]:checked').count(), 0, 'new agents start with no implicit permissions');
  for (const checkbox of await page.locator('input[data-testid^="checkbox-agent-action-"]').all()) {
    await checkbox.uncheck();
  }
  await page.getByTestId("checkbox-agent-action-crm.opportunity.create").check();
  const agentCreated = recordResponse("agent");
  await page.getByTestId("button-save").click();
  const agent = await saved(agentCreated);
  assert.equal(agent.clientId, client.id);
  assert.equal(agent.aiModel, "gpt-6-luna");
  assert.deepEqual(agent.allowedActions, ["crm.opportunity.create"]);
  await page.getByTestId("row-instruction-version-1").waitFor();

  mark("update instructions and preserve the previous version");
  await page.getByTestId("input-content").fill(markers.agentInstructions);
  const updated = page.waitForResponse(response =>
    new URL(response.url()).pathname === `/api/records/${agent.id}`
    && response.request().method() === "PUT");
  await page.getByTestId("button-save").click();
  assert.equal((await updated).status(), 200);
  await page.getByTestId("row-instruction-version-2").waitFor();
  assert.match(await page.getByTestId("row-instruction-version-1").innerText(), /initial version/);

  for (const locale of ["es", "it"]) {
    mark(`reload the saved agent, company link, permissions and history in ${locale}`);
    const languageSaved = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/settings" && response.request().method() === "PUT");
    await page.locator("aside").getByTestId(`button-lang-${locale}`).click();
    assert.equal((await languageSaved).status(), 200);
    await page.reload();
    await page.getByTestId(`item-agent-${agent.id}`).click();
    await page.getByTestId("row-instruction-version-2").waitFor();
    assert.equal(await page.getByTestId("input-content").inputValue(), markers.agentInstructions);
    assert.equal(await page.getByTestId("input-context").inputValue(), markers.agentContext);
    assert.equal(await page.getByTestId("select-ai-model").inputValue(), "gpt-6-luna");
    assert.equal(await page.getByTestId("select-clientId").innerText(), clientTitle);
    assert.equal(await page.getByTestId("checkbox-agent-action-crm.opportunity.create").isChecked(), true);
    assert.equal(await page.getByTestId("checkbox-agent-action-crm.activity.create").isChecked(), false);
    assert.match(await page.getByTestId("row-instruction-version-1").innerText(), /initial version/);
  }
  console.log("PASS: company and agent UI creation, explicit permission, versioned instructions and IT/ES reload persistence");
  await runPromptAgentWorkflowSmoke(page, origin, { ...client, title: clientTitle }, suffix, mark);
  return { client, agent };
}
