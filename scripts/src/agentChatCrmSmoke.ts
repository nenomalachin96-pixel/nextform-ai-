import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";

type Locale = "it" | "es";
type SmokeMark = (step: string) => void;

const copy = {
  it: {
    opportunityPreview: "Anteprima opportunità",
    pending: "Da confermare",
    saveOpportunity: "Salva nel CRM",
    opportunityDuplicate: "Esiste già un’opportunità equivalente.",
    openOpportunityDuplicate: "Apri opportunità esistente",
    opportunityToast: "Opportunità creata",
    leadPreview: "Anteprima lead",
    saveLead: "Salva lead",
    leadRetry: "Riprova",
    leadError: "Salvataggio non riuscito. I dati sono conservati; puoi riprovare.",
    leadToast: "Lead creato",
    leadDuplicate: "Lead già presente nel CRM.",
    openLeadDuplicate: "Apri lead esistente",
    activityPreview: "Anteprima attività",
    saveActivity: "Salva attività",
    activityRetry: "Riprova",
    activityError: "Salvataggio non riuscito. I dati sono conservati; puoi riprovare.",
    activityToast: "Attività creata",
    activityDuplicate: "Attività equivalente già presente per questa opportunità.",
    openActivityDuplicate: "Apri opportunità collegata",
  },
  es: {
    opportunityPreview: "Vista previa de oportunidad",
    pending: "Pendiente de confirmar",
    saveOpportunity: "Guardar en CRM",
    opportunityDuplicate: "Ya existe una oportunidad equivalente.",
    openOpportunityDuplicate: "Abrir oportunidad existente",
    opportunityToast: "Oportunidad creada",
    leadPreview: "Vista previa del lead",
    saveLead: "Guardar lead",
    leadRetry: "Reintentar",
    leadError: "No se pudo guardar. Los datos se conservaron; puedes volver a intentarlo.",
    leadToast: "Lead creado",
    leadDuplicate: "El lead ya existe en el CRM.",
    openLeadDuplicate: "Abrir lead existente",
    activityPreview: "Vista previa de actividad",
    saveActivity: "Guardar actividad",
    activityRetry: "Reintentar",
    activityError: "No se pudo guardar. Los datos se conservaron; puedes volver a intentarlo.",
    activityToast: "Actividad creada",
    activityDuplicate: "Ya existe una actividad equivalente para esta oportunidad.",
    openActivityDuplicate: "Abrir oportunidad vinculada",
  },
} satisfies Record<Locale, Record<string, string>>;

function makeMessages(locale: Locale) {
  const tag = "NEXTFORM";
  const text = locale === "it"
    ? {
        oppCreate: "Preparo una nuova opportunità con i dati raccolti.",
        oppDuplicate: "Verifica questa proposta prima di salvarla.",
        leadQuestion: "Quali sono il nome e l’email del contatto?",
        leadDuplicate: "Controllo se questo lead è già presente.",
        activityCreate: "Preparo il follow-up collegato all’opportunità scelta.",
        activityDuplicate: "Controllo l’attività collegata.",
      }
    : {
        oppCreate: "Preparo una nueva oportunidad con los datos recopilados.",
        oppDuplicate: "Revisa esta propuesta antes de guardarla.",
        leadQuestion: "¿Cuáles son el nombre y el correo del contacto?",
        leadDuplicate: "Compruebo si este lead ya existe.",
        activityCreate: "Preparo el seguimiento vinculado a la oportunidad elegida.",
        activityDuplicate: "Compruebo la actividad vinculada.",
      };
  const prefix = locale === "it" ? "it" : "es";
  const company = (suffix: string) => `E2E ${prefix} ${suffix} ${randomUUID().slice(0, 8)}`;
  const make = (id: string, visible: string, kind: "OPPORTUNITY" | "LEAD" | "ACTIVITY", data: unknown) => ({
    id,
    role: "assistant",
    content: `${visible}\n<${tag}_${kind}_DRAFT>${JSON.stringify(data)}</${tag}_${kind}_DRAFT>`,
    status: "complete",
    createdAt: new Date().toISOString(),
    opportunityId: null,
    clientId: null,
  });

  const opportunityCreate = company("pipeline");
  const opportunityDuplicate = company("duplicate opportunity");
  const leadCreateEmail = `lead-${randomUUID()}@example.test`;
  const leadDuplicateEmail = `duplicate-${randomUUID()}@example.test`;
  const activityTitle = company("follow-up");
  const activityDuplicateTitle = company("duplicate activity");

  return {
    names: { opportunityCreate, opportunityDuplicate, leadCreateEmail, leadDuplicateEmail, activityTitle, activityDuplicateTitle },
    messages: [
      make(`e2e-${prefix}-opportunity-create`, text.oppCreate, "OPPORTUNITY", {
        mode: "create", companyName: opportunityCreate, contact: "Test Contact",
        need: "Automazione qualificazione", service: "Consulenza IA", source: "email",
      }),
      make(`e2e-${prefix}-opportunity-duplicate`, text.oppDuplicate, "OPPORTUNITY", {
        mode: "create", companyName: opportunityDuplicate, contact: "Test Contact",
        need: "Analisi processi", service: "Consulenza IA", source: "manual",
      }),
      make(`e2e-${prefix}-lead-create`, text.leadQuestion, "LEAD", {
        name: "", companyName: company("lead company"), email: null, phone: null, username: null,
        originalMessage: locale === "it"
          ? "Richiesta di demo per automatizzare la qualificazione."
          : "Solicitud de demo para automatizar la calificación.",
        source: "email",
      }),
      make(`e2e-${prefix}-lead-duplicate`, text.leadDuplicate, "LEAD", {
        name: `Existing ${prefix} lead`, companyName: company("existing lead"), email: leadDuplicateEmail,
        phone: null, username: null, originalMessage: "Richiesta di informazioni.", source: "manual",
      }),
      make(`e2e-${prefix}-activity-create`, text.activityCreate, "ACTIVITY", {
        type: "follow_up", title: activityTitle, description: "Prossimo contatto", dueDate: null, priority: "normal",
      }),
      make(`e2e-${prefix}-activity-duplicate`, text.activityDuplicate, "ACTIVITY", {
        type: "follow_up", title: activityDuplicateTitle, description: "", dueDate: null, priority: "normal",
      }),
    ],
  };
}

async function visible(locator: ReturnType<Page["getByTestId"]>) {
  await locator.waitFor({ state: "visible", timeout: 15_000 });
}

async function setLocale(page: Page, locale: Locale) {
  const button = page.getByTestId(`button-lang-${locale}`).first();
  await visible(button);
  if (await button.getAttribute("aria-pressed") !== "true") {
    const saved = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await button.click();
    await saved;
  }
  await page.locator(`[data-testid="button-lang-${locale}"][aria-pressed="true"]`)
    .first().waitFor({ state: "visible", timeout: 15_000 });
}

async function waitForAgentChat(page: Page, url: string) {
  await page.goto(url);
  for (const id of [
    "card-agent-opportunity-preview",
    "card-agent-lead-preview",
    "card-agent-activity-preview",
  ]) await visible(page.getByTestId(id).first());
}

export async function runAgentChatCrmSmoke(
  page: Page,
  webOrigin: string,
  existingOpportunityId: string,
  mark: SmokeMark,
) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const originHeaders = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const agentResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers: originHeaders,
    data: {
      kind: "agent",
      title: `E2E CRM agent ${randomUUID()}`,
      content: "Test fixture agent; do not call external providers.",
      agentType: "conversational",
      aiProvider: "openai",
      aiModel: "gpt-4o-mini",
      allowedActions: ["crm.opportunity.create", "crm.lead.create", "crm.activity.create"],
    },
  });
  const responseBody = await agentResponse.json().catch(() => null) as { error?: unknown; code?: unknown; id?: unknown } | null;
  const responseCode = [responseBody?.code, responseBody?.error]
    .find((value): value is string => typeof value === "string" && /^[A-Z0-9_:-]{1,80}$/.test(value));
  assert.equal(agentResponse.status(), 201, `create isolated conversational agent (sanitized code: ${responseCode ?? "UNAVAILABLE"})`);
  const agentId = typeof responseBody?.id === "string" ? responseBody.id : "";
  assert.ok(agentId);
  const chatUrl = `${webOrigin}/agents/${encodeURIComponent(agentId)}/chat`;
  let activeLocale: Locale = "it";
  let active = makeMessages(activeLocale);

  await page.route(`**/api/agents/${agentId}/chat`, async (route) => {
    if (!["GET", "POST"].includes(route.request().method())) return route.continue();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        agentId,
        provider: "openai",
        opportunityId: null,
        updatedAt: new Date().toISOString(),
        isProcessing: false,
        messages: active.messages,
      }),
    });
  });

  await page.route("**/api/records*", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const body = request.postDataJSON() as { title?: string };
      if (body.title === active.names.opportunityDuplicate) {
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ error: "DUPLICATE", existingRecordId: existingOpportunityId }),
        });
      }
    }
    return route.continue();
  });

  const leadFailureSeen = new Set<string>();
  let duplicateLeadTarget = existingOpportunityId;
  await page.route("**/api/lead-inbox", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const body = request.postDataJSON() as { name?: string; email?: string };
    if (body.name === active.names.leadDuplicateEmail || body.email === active.names.leadDuplicateEmail) {
      return route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ error: "DUPLICATE", existingRecordId: duplicateLeadTarget }),
      });
    }
    if (body.email === active.names.leadCreateEmail && !leadFailureSeen.has(active.names.leadCreateEmail)) {
      leadFailureSeen.add(active.names.leadCreateEmail);
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "TEMPORARY_TEST_FAILURE" }),
      });
    }
    return route.continue();
  });

  const activityFailureSeen = new Set<string>();
  await page.route("**/api/opportunities/*/activities", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const body = request.postDataJSON() as { title?: string };
    if (body.title === active.names.activityDuplicateTitle) {
      return route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ error: "DUPLICATE", existingRecordId: "e2e-existing-activity" }),
      });
    }
    if (body.title === active.names.activityTitle && !activityFailureSeen.has(active.names.activityTitle)) {
      activityFailureSeen.add(active.names.activityTitle);
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "TEMPORARY_TEST_FAILURE" }),
      });
    }
    return route.continue();
  });

  for (const locale of ["it", "es"] as const) {
    activeLocale = locale;
    active = makeMessages(locale);
    const labels = copy[locale];
    mark(`agent chat CRM proposals in ${locale}`);
    await setLocale(page, locale);
    await waitForAgentChat(page, chatUrl);

    const opportunityCards = page.getByTestId("card-agent-opportunity-preview");
    const leadCards = page.getByTestId("card-agent-lead-preview");
    const activityCards = page.getByTestId("card-agent-activity-preview");
    assert.equal(await opportunityCards.count(), 2);
    assert.equal(await leadCards.count(), 2);
    assert.equal(await activityCards.count(), 2);
    await visible(opportunityCards.first().getByText(labels.opportunityPreview));
    await visible(opportunityCards.first().getByText(labels.pending));
    await visible(leadCards.first().getByText(labels.leadPreview));
    await visible(leadCards.first().getByText(labels.pending));
    await visible(activityCards.first().getByText(labels.activityPreview));
    await visible(activityCards.first().getByText(labels.pending));

    const questionMessageId = `e2e-${locale}-lead-create`;
    const questionText = await page.getByTestId(`text-message-content-${questionMessageId}`).innerText();
    const questionCount = (questionText.match(/[?？]/g) ?? []).length;
    assert.ok(questionCount <= 3, `the lead draft asks at most three questions in ${locale}`);
    assert.ok(!questionText.includes("<NEXTFORM_"), "draft metadata is hidden from the visible chat text");

    const opportunityCard = opportunityCards.nth(0);
    const opportunitySave = opportunityCard.getByTestId("button-save-agent-opportunity");
    await visible(opportunitySave);
    await opportunitySave.click();
    await page.getByText(labels.opportunityToast, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    await visible(opportunityCard.getByText(locale === "it" ? "Salvata nel CRM" : "Guardada en el CRM"));

    const duplicateOpportunityCard = opportunityCards.nth(1);
    await duplicateOpportunityCard.getByTestId("button-save-agent-opportunity").click();
    const opportunityError = duplicateOpportunityCard.getByTestId("text-agent-opportunity-save-error");
    await visible(opportunityError);
    assert.equal((await opportunityError.innerText()).trim(), labels.opportunityDuplicate);
    await duplicateOpportunityCard.getByTestId("button-open-duplicate-agent-opportunity").click();
    await page.waitForURL("**/opportunities?open=*");
    assert.equal(new URL(page.url()).searchParams.get("open"), existingOpportunityId);
    await waitForAgentChat(page, chatUrl);

    const leadCard = page.getByTestId("card-agent-lead-preview").nth(0);
    assert.ok((await leadCard.getByTestId("input-agent-lead-company").inputValue()).includes(`E2E ${locale}`));
    assert.equal(await leadCard.getByTestId("input-agent-lead-message").inputValue(),
      locale === "it"
        ? "Richiesta di demo per automatizzare la qualificazione."
        : "Solicitud de demo para automatizar la calificación.");
    assert.equal(await leadCard.getByTestId("button-save-agent-lead").isDisabled(), true,
      "lead confirmation remains disabled until missing identity fields are supplied");
    await leadCard.getByTestId("input-agent-lead-name").fill(`E2E lead ${locale}`);
    await leadCard.getByTestId("input-agent-lead-email").fill(active.names.leadCreateEmail);

    await leadCard.getByTestId("button-save-agent-lead").click();
    const leadError = leadCard.getByTestId("text-agent-lead-error");
    await visible(leadError);
    assert.equal((await leadError.innerText()).trim(), labels.leadError);
    assert.equal(await leadCard.getByTestId("input-agent-lead-name").inputValue(), `E2E lead ${locale}`);
    assert.equal(await leadCard.getByTestId("input-agent-lead-email").inputValue(), active.names.leadCreateEmail);
    await leadCard.getByTestId("button-save-agent-lead").click();
    await page.getByText(labels.leadToast, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    await visible(leadCard.getByText(locale === "it" ? "Lead salvato" : "Lead guardado"));
    mark(`agent chat lead list after save in ${locale}`);
    const createdLead = await page.request.get(`${webOrigin}/api/lead-inbox`);
    const leadBody = await createdLead.json().catch(() => null) as { error?: unknown; code?: unknown } | Array<{ id: string; email?: string | null }> | null;
    const leadCode = leadBody && !Array.isArray(leadBody)
      ? [leadBody.code, leadBody.error].find((value): value is string => typeof value === "string" && /^[A-Z0-9_:-]{1,80}$/.test(value))
      : undefined;
    assert.equal(createdLead.status(), 200, `lead inbox list remains available after creation (sanitized code: ${leadCode ?? "UNAVAILABLE"})`);
    const leadRows = Array.isArray(leadBody) ? leadBody as Array<{ id: string; email?: string | null }> : [];
    const savedLead = leadRows.find((row) => row.email === active.names.leadCreateEmail);
    assert.ok(savedLead?.id, "the retry creates the lead in the isolated database");
    duplicateLeadTarget = savedLead.id;

    const duplicateLeadCard = page.getByTestId("card-agent-lead-preview").nth(1);
    await duplicateLeadCard.getByTestId("button-save-agent-lead").click();
    const duplicateLeadError = duplicateLeadCard.getByTestId("text-agent-lead-error");
    await visible(duplicateLeadError);
    assert.equal((await duplicateLeadError.innerText()).trim(), labels.leadDuplicate);
    await duplicateLeadCard.getByTestId("button-open-agent-lead-duplicate").click();
    await page.waitForURL("**/lead-inbox?open=*");
    assert.equal(new URL(page.url()).searchParams.get("open"), savedLead.id);
    await waitForAgentChat(page, chatUrl);

    const activityCard = page.getByTestId("card-agent-activity-preview").nth(0);
    const opportunitySelect = activityCard.getByTestId("select-agent-activity-opportunity");
    await opportunitySelect.selectOption(existingOpportunityId);
    const dueDate = await activityCard.getByTestId("input-agent-activity-due-date").inputValue();
    assert.match(dueDate, /^\d{4}-\d{2}-\d{2}$/, "activity date is prefilled");
    assert.equal(await activityCard.getByTestId("input-agent-activity-title").inputValue(), active.names.activityTitle);
    await activityCard.getByTestId("button-save-agent-activity").click();
    const activityError = activityCard.getByTestId("text-agent-activity-error");
    await visible(activityError);
    assert.equal((await activityError.innerText()).trim(), labels.activityError);
    assert.equal(await activityCard.getByTestId("input-agent-activity-title").inputValue(), active.names.activityTitle);
    assert.equal(await opportunitySelect.inputValue(), existingOpportunityId);
    await activityCard.getByTestId("button-save-agent-activity").click();
    await page.getByText(labels.activityToast, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    await visible(activityCard.getByText(locale === "it" ? "Attività salvata" : "Actividad guardada"));
    mark(`agent chat activity list after save in ${locale}`);
    const activityRowsResponse = await page.request.get(
      `${webOrigin}/api/activities?opportunityId=${encodeURIComponent(existingOpportunityId)}`,
    );
    const activityBody = await activityRowsResponse.json().catch(() => null) as { error?: unknown; code?: unknown } | Array<{ id: string; title: string }> | null;
    const activityCode = activityBody && !Array.isArray(activityBody)
      ? [activityBody.code, activityBody.error].find((value): value is string => typeof value === "string" && /^[A-Z0-9_:-]{1,80}$/.test(value))
      : undefined;
    assert.equal(activityRowsResponse.status(), 200, `opportunity activity list remains available after creation (sanitized code: ${activityCode ?? "UNAVAILABLE"})`);
    const activityRows = Array.isArray(activityBody) ? activityBody as Array<{ id: string; title: string }> : [];
    assert.ok(activityRows.some((row) => row.title === active.names.activityTitle),
      "the retried activity is linked to the selected opportunity");

    const duplicateActivityCard = page.getByTestId("card-agent-activity-preview").nth(1);
    await duplicateActivityCard.getByTestId("select-agent-activity-opportunity").selectOption(existingOpportunityId);
    await duplicateActivityCard.getByTestId("button-save-agent-activity").click();
    const duplicateActivityError = duplicateActivityCard.getByTestId("text-agent-activity-error");
    await visible(duplicateActivityError);
    assert.equal((await duplicateActivityError.innerText()).trim(), labels.activityDuplicate);
    await duplicateActivityCard.getByTestId("button-open-agent-activity-duplicate").click();
    await page.waitForURL("**/opportunities?open=*");
    assert.equal(new URL(page.url()).searchParams.get("open"), existingOpportunityId);
  }
}
