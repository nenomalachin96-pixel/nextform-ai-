import assert from "node:assert/strict";
import type { Page } from "playwright-core";

type SmokeMark = (step: string) => void;

export async function runAcquisitionStrategySmoke(page: Page, origin: string, mark: SmokeMark) {
  mark("verify acquisition strategy endpoint remains private");
  const browser = page.context().browser();
  assert.ok(browser);
  const anonymousContext = await browser!.newContext();
  const anonymous = await anonymousContext.request.get(`${origin}/api/acquisition-strategies`);
  assert.equal(anonymous.status(), 401);
  await anonymousContext.close();

  const projectTitle = `QA Strategy Project ${Date.now()}`;
  mark("create an isolated CRM project for acquisition strategy");
  const projectResponse = await page.request.post(`${origin}/api/records`, {
    data: { kind: "project", title: projectTitle, status: "active" },
  });
  assert.equal(projectResponse.status(), 201, "create a project only in the disposable smoke database");
  const project = await projectResponse.json() as { id: string; title: string };

  mark("create and autosave the strategy draft");
  await page.goto(`${origin}/acquisition-strategy/new`);
  await page.getByTestId("acquisition-wizard").waitFor({ state: "visible" });
  await page.getByTestId("problem-lead_capture").click();
  await page.getByTestId("problem-lead_attention").click();
  await page.getByTestId("problem-follow_ups").click();
  await page.getByTestId("problem-ltv").click();
  await page.getByTestId("problem-loyalty").click();
  assert.equal(await page.getByTestId("text-problem-count").innerText(), "4 / 4");
  await page.getByTestId("input-custom-problem").fill("Test fixture: lead senza follow-up");
  const draftSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname.startsWith("/api/acquisition-strategies/")
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.getByTestId("button-step-next").click();
  await draftSaved;

  mark("add a niche and confirm unsourced market size is unavailable");
  await page.getByTestId("input-new-niche").fill("QA niche only");
  await page.getByTestId("button-add-niche").click();
  assert.match(await page.getByTestId("text-niche-count").innerText(), /^1 \/ 20 (nicchia|nicho)$/);
  const card = page.locator('[data-testid^="niche-card-"]').first();
  await card.waitFor({ state: "visible" });
  const cardTestId = await card.getAttribute("data-testid");
  assert.ok(cardTestId);
  const nicheId = cardTestId!.replace("niche-card-", "");
  assert.match(await page.getByTestId(`text-market-size-${nicheId}`).innerText(), /non disponibile|no disponible/i);
  await page.getByTestId(`input-audience-${nicheId}`).fill("500");
  assert.match(await page.getByTestId(`text-market-size-${nicheId}`).innerText(), /non disponibile|no disponible/i);
  const nicheSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/acquisition-strategies/${(new URL(page.url())).pathname.split("/").pop()}`
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.getByTestId("button-step-next").click();
  await nicheSaved;

  mark("verify authenticated AI generation fails explicitly without a key");
  const strategyId = new URL(page.url()).pathname.split("/").pop();
  assert.ok(strategyId);
  const noKey = await page.request.post(`${origin}/api/acquisition-strategies/${strategyId}/analyze`, {
    data: { nicheId },
  });
  assert.equal(noKey.status(), 503);
  const noKeyBody = await noKey.json() as { error?: string };
  assert.equal(noKeyBody.error, "OPENAI_NOT_CONFIGURED");
  await page.getByTestId(`button-analyze-${nicheId}`).click();
  await page.getByTestId("text-wizard-error").waitFor({ state: "visible" });
  assert.match((await page.getByTestId("text-wizard-error").innerText()).toLowerCase(), /openai|chiave|secret/);
  assert.equal(await page.locator(`[data-testid="analysis-${nicheId}"]`).getByText(/nessuna analisi generata|aún no hay análisis/i).count(), 1);
  const retryNoKey = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/acquisition-strategies/${strategyId}/analyze`
    && response.status() === 503, { timeout: 15_000 });
  await page.getByTestId("button-retry-operation").click();
  await retryNoKey;
  assert.equal(await page.locator(`[data-testid="analysis-${nicheId}"]`).getByText(/nessuna analisi generata|aún no hay análisis/i).count(), 1);

  mark("verify draft recovery");
  const stepBackSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/acquisition-strategies/${strategyId}`
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.getByTestId("button-step-back").click();
  await stepBackSaved;
  await page.reload();
  await page.getByTestId("acquisition-wizard").waitFor({ state: "visible" });
  await page.getByTestId("wizard-step-1").click();
  assert.equal(await page.getByTestId("input-custom-problem").inputValue(), "Test fixture: lead senza follow-up");
  await page.getByTestId("wizard-step-2").click();
  assert.equal(await page.getByTestId("input-niche-name-" + nicheId).inputValue(), "QA niche only");
  assert.equal(await page.getByTestId(`input-audience-${nicheId}`).inputValue(), "500");
  const sourceSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/acquisition-strategies/${strategyId}`
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.getByTestId(`input-audience-source-${nicheId}`).fill("QA fixture only — dato sintetico di test");
  await sourceSaved;

  mark("verify bilingual language persistence");
  const spanishSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings"
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.locator("aside").getByTestId("button-lang-es").click();
  assert.equal(await page.getByTestId("step-niches").locator("h2").innerText(), "Elige nichos para validar");
  await spanishSave;
  await page.reload();
  await page.getByTestId("acquisition-wizard").waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("button-step-next").innerText(), "Siguiente");
  const italianSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings"
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.locator("aside").getByTestId("button-lang-it").click();
  assert.equal(await page.getByTestId("step-niches").locator("h2").innerText(), "Scegli nicchie da verificare");
  await italianSave;

  mark("verify simulator, prompt generation and project-linked save");
  await page.getByTestId("wizard-step-5").click();
  const bodyWidth = await page.evaluate(() => {
    const browser = globalThis as unknown as {
      document: { documentElement: { scrollWidth: number } };
      innerWidth: number;
    };
    return browser.document.documentElement.scrollWidth - browser.innerWidth;
  });
  assert.ok(bodyWidth <= 2, "wizard should not overflow horizontally at desktop width");
  assert.ok(await page.getByTestId("simulator-scenario-conservative").isVisible());
  assert.ok(await page.getByTestId("range-sim-leads").isVisible());
  await page.getByTestId("input-sim-leads").fill("100");
  await page.getByTestId("input-sim-budget").fill("500");
  await page.getByTestId("input-sim-ticket").fill("1000");
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileWizardWidth = await page.evaluate(() => {
    const browser = globalThis as unknown as {
      document: { documentElement: { scrollWidth: number } };
      innerWidth: number;
    };
    return browser.document.documentElement.scrollWidth - browser.innerWidth;
  });
  assert.ok(mobileWizardWidth <= 2, "wizard simulator should fit a mobile viewport without page-level horizontal overflow");
  await page.getByTestId("wizard-step-6").click();
  await page.getByTestId("input-landing-agency").fill("NEXTFORM QA");
  await page.getByTestId("select-landing-niche").selectOption(nicheId);
  await page.getByTestId("select-landing-language").selectOption("es");
  await page.getByTestId("button-compose-landing").click();
  assert.match(await page.getByTestId("textarea-landing-prompt").inputValue(), /Guía para crear una página de captación/);
  const promptSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/records"
    && response.request().method() === "POST"
    && response.ok(), { timeout: 15_000 });
  await page.getByTestId("button-save-prompt").click();
  await promptSaved;
  await page.getByTestId("text-prompt-status").waitFor({ state: "visible" });
  await page.getByTestId("wizard-step-7").click();
  await page.getByTestId("select-strategy-project").selectOption(project.id);
  assert.equal(await page.getByTestId("button-final-save").isEnabled(), true);
  const finalSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/acquisition-strategies/${strategyId}`
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.getByTestId("button-final-save").click();
  await finalSave;
  const savedResponse = await page.request.get(`${origin}/api/acquisition-strategies/${strategyId}`);
  assert.equal(savedResponse.status(), 200);
  const saved = await savedResponse.json() as {
    status: string;
    projectId: string;
    data: { landingPage: { promptRecordId: string | null } };
  };
  assert.equal(saved.status, "saved");
  assert.equal(saved.projectId, project.id);
  assert.ok(saved.data.landingPage.promptRecordId);
  const promptsResponse = await page.request.get(`${origin}/api/records?kind=prompt`);
  const prompts = await promptsResponse.json() as Array<{ id: string; projectId?: string }>;
  assert.ok(prompts.some((prompt) =>
    prompt.id === saved.data.landingPage.promptRecordId && prompt.projectId === project.id));
  const strategyReplay = await page.request.post(`${origin}/api/acquisition-strategies`, {
    data: saved,
  });
  assert.equal(strategyReplay.status(), 201, "replaying the same strategy ID is idempotent");
  const strategyList = await page.request.get(`${origin}/api/acquisition-strategies`);
  const strategyRows = await strategyList.json() as Array<{ id: string }>;
  assert.equal(strategyRows.filter((item) => item.id === strategyId).length, 1);

  mark("verify CRM opportunity requires explicit confirmation");
  const beforeResponse = await page.request.get(`${origin}/api/records?kind=opportunity`);
  const before = await beforeResponse.json() as Array<{ id: string }>;
  await page.getByTestId("button-open-opportunity").click();
  assert.equal(await page.getByTestId("button-confirm-opportunity").isDisabled(), true);
  const afterPrepareResponse = await page.request.get(`${origin}/api/records?kind=opportunity`);
  const afterPrepare = await afterPrepareResponse.json() as Array<{ id: string }>;
  assert.equal(afterPrepare.length, before.length, "opening the opportunity confirmation form must not create a record");
  await page.getByTestId("checkbox-confirm-opportunity").check();
  const opportunityCreate = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/records"
    && response.request().method() === "POST"
    && response.ok(), { timeout: 15_000 });
  await page.getByTestId("button-confirm-opportunity").click();
  await opportunityCreate;
  const mobileWidth = await page.evaluate(() => {
    const browser = globalThis as unknown as {
      document: { documentElement: { scrollWidth: number } };
      innerWidth: number;
    };
    return browser.document.documentElement.scrollWidth - browser.innerWidth;
  });
  assert.ok(mobileWidth <= 2, "destination remains usable at a mobile viewport without page-level horizontal overflow");
}
