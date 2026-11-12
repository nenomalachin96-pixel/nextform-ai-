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
    reviewOpportunity: "Modifica e conferma",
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
    leadUpdated: "Lead aggiornato",
    activityPreview: "Anteprima attività",
    saveActivity: "Salva attività",
    activityRetry: "Riprova",
    activityError: "Salvataggio non riuscito. I dati sono conservati; puoi riprovare.",
    activityPending: "Da confermare",
    activitySavedBadge: "Salvata",
    activitySaved: "Attività salvata",
    openActivityOpportunity: "Apri opportunità",
    activityToast: "Attività creata",
    activityDuplicate: "Attività equivalente già presente per questa opportunità.",
    openActivityDuplicate: "Apri opportunità collegata",
    activityUpdated: "Attività aggiornata",
  },
  es: {
    opportunityPreview: "Vista previa de oportunidad",
    pending: "Pendiente de confirmar",
    saveOpportunity: "Guardar en CRM",
    reviewOpportunity: "Editar y confirmar",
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
    leadUpdated: "Lead actualizado",
    activityPreview: "Vista previa de actividad",
    saveActivity: "Guardar actividad",
    activityRetry: "Reintentar",
    activityError: "No se pudo guardar. Los datos se conservaron; puedes volver a intentarlo.",
    activityPending: "Pendiente de confirmar",
    activitySavedBadge: "Guardada",
    activitySaved: "Actividad guardada",
    openActivityOpportunity: "Abrir oportunidad",
    activityToast: "Actividad creada",
    activityDuplicate: "Ya existe una actividad equivalente para esta oportunidad.",
    openActivityDuplicate: "Abrir oportunidad vinculada",
    activityUpdated: "Actividad actualizada",
  },
} satisfies Record<Locale, Record<string, string>>;

function makeMessages(locale: Locale, updateTargets: { leadId: string; activityId: string; opportunityId: string }) {
  const tag = "NEXTFORM";
  const text = locale === "it"
    ? {
        oppCreate: "Preparo una nuova opportunità con i dati raccolti.",
        oppDuplicate: "Verifica questa proposta prima di salvarla.",
        leadQuestion: "Quali sono il nome e l’email del contatto?",
        leadDuplicate: "Controllo se questo lead è già presente.",
        activityCreate: "Preparo il follow-up collegato all’opportunità scelta.",
        activityDuplicate: "Controllo l’attività collegata.",
         leadUpdate: "Aggiorno i dati CRM del lead collegato.",
         activityUpdate: "Aggiorno l’attività collegata.",
      }
    : {
        oppCreate: "Preparo una nueva oportunidad con los datos recopilados.",
        oppDuplicate: "Revisa esta propuesta antes de guardarla.",
        leadQuestion: "¿Cuáles son el nombre y el correo del contacto?",
        leadDuplicate: "Compruebo si este lead ya existe.",
        activityCreate: "Preparo el seguimiento vinculado a la oportunidad elegida.",
        activityDuplicate: "Compruebo la actividad vinculada.",
         leadUpdate: "Actualizo los datos CRM del lead vinculado.",
         activityUpdate: "Actualizo la actividad vinculada.",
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
        opportunityId: updateTargets.opportunityId,
      }),
      make(`e2e-${prefix}-lead-duplicate`, text.leadDuplicate, "LEAD", {
        name: `Existing ${prefix} lead`, companyName: company("existing lead"), email: leadDuplicateEmail,
        phone: null, username: null, originalMessage: "Richiesta di informazioni.", source: "manual",
      }),
      make(`e2e-${prefix}-lead-update`, text.leadUpdate, "LEAD", {
        mode: "update", ...(locale === "es" ? { leadId: updateTargets.leadId } : {}),
        status: locale === "it" ? "qualified" : "to_verify",
      }),
      make(`e2e-${prefix}-activity-create`, text.activityCreate, "ACTIVITY", {
        type: "follow_up", title: activityTitle, description: "Prossimo contatto", dueDate: null, priority: "normal",
      }),
      make(`e2e-${prefix}-activity-duplicate`, text.activityDuplicate, "ACTIVITY", {
        type: "follow_up", title: activityDuplicateTitle, description: "", dueDate: null, priority: "normal",
      }),
      make(`e2e-${prefix}-activity-update`, text.activityUpdate, "ACTIVITY", {
        mode: "update", activityId: updateTargets.activityId,
        status: "completed",
      }),
    ],
  };
}

async function visible(locator: ReturnType<Page["getByTestId"]>) {
  await locator.waitFor({ state: "visible", timeout: 15_000 });
}

async function setLocale(page: Page, locale: Locale) {
  const button = page.locator(`[data-testid="button-lang-${locale}"]:visible`).first();
  await visible(button);
  if (await button.getAttribute("aria-pressed") !== "true") {
    const saved = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT", { timeout: 15_000 });
    await button.click();
    const response = await saved;
    assert.equal(response.status(), 200, `persist ${locale} language preference`);
    const settings = await page.request.get(`${new URL(page.url()).origin}/api/settings`);
    assert.equal(settings.status(), 200);
    assert.equal((await settings.json() as { language: string }).language, locale);
  }
  await page.locator(`[data-testid="button-lang-${locale}"][aria-pressed="true"]:visible`)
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
      allowedActions: [
        "crm.opportunity.create", "crm.opportunity.update",
        "crm.lead.create", "crm.lead.update",
        "crm.activity.update",
      ],
    },
  });
  const responseBody = await agentResponse.json().catch(() => null) as { error?: unknown; code?: unknown; id?: unknown } | null;
  const responseCode = [responseBody?.code, responseBody?.error]
    .find((value): value is string => typeof value === "string" && /^[A-Z0-9_:-]{1,80}$/.test(value));
  assert.equal(agentResponse.status(), 201, `create isolated conversational agent (sanitized code: ${responseCode ?? "UNAVAILABLE"})`);
  const agentId = typeof responseBody?.id === "string" ? responseBody.id : "";
  assert.ok(agentId);
  const updateLeadEmail = `agent-update-${randomUUID()}@example.test`;
  const leadResponse = await page.request.post(`${webOrigin}/api/lead-inbox`, {
    headers: originHeaders,
    data: {
      source: "manual",
      name: "Isolated CRM update lead",
      email: updateLeadEmail,
      originalMessage: "Isolated lead used only by the agent CRM smoke test.",
    },
  });
  assert.equal(leadResponse.status(), 201, "create isolated lead update fixture");
  const leadFixtureBody = await leadResponse.json() as { lead?: { id?: string } };
  const leadUpdateId = leadFixtureBody.lead?.id ?? "";
  assert.ok(leadUpdateId);
  const leadStatusResponse = await page.request.patch(`${webOrigin}/api/lead-inbox/${leadUpdateId}`, {
    headers: originHeaders,
    data: { status: "in_review" },
  });
  assert.equal(leadStatusResponse.status(), 200, "set isolated lead fixture status");

  const activityUpdateTitle = `E2E existing activity ${randomUUID().slice(0, 8)}`;
  const activityResponse = await page.request.post(
    `${webOrigin}/api/opportunities/${encodeURIComponent(existingOpportunityId)}/activities`,
    {
      headers: originHeaders,
      data: {
        type: "follow_up",
        title: activityUpdateTitle,
        description: "Isolated activity used only by the agent CRM smoke test.",
        dueDate: new Date().toISOString().slice(0, 10),
        status: "open",
        priority: "normal",
      },
    },
  );
  assert.equal(activityResponse.status(), 201, "create isolated activity update fixture");
  const activityFixtureBody = await activityResponse.json() as { id?: string };
  const activityUpdateId = activityFixtureBody.id ?? "";
  assert.ok(activityUpdateId);
  const opportunitiesResponse = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
  assert.equal(opportunitiesResponse.status(), 200, "read isolated opportunity for linked activity assertions");
  const opportunitiesBody = await opportunitiesResponse.json() as Array<{ id: string; title: string }>;
  const existingOpportunityTitle = opportunitiesBody.find((record) => record.id === existingOpportunityId)?.title;
  assert.ok(existingOpportunityTitle);
  let exactRoutingOpportunity = opportunitiesBody.find((record) => record.title === "Clinica Demo Test");
  if (!exactRoutingOpportunity) {
    const response = await page.request.post(`${webOrigin}/api/records`, {
      headers: originHeaders,
      data: {
        kind: "opportunity",
        title: "Clinica Demo Test",
        source: "manual",
        contact: "Isolated QA contact",
        need: "Isolated agent routing regression fixture",
        interestedService: "QA only",
        status: "new",
        probability: 10,
        nextAction: "Review isolated QA fixture",
        nextActionDate: "2026-11-07",
      },
    });
    assert.equal(response.status(), 201, "create exact-name opportunity in the temporary test workspace");
    const body = await response.json() as { id?: string; title?: string };
    assert.ok(body.id);
    exactRoutingOpportunity = { id: body.id, title: body.title ?? "Clinica Demo Test" };
  }
  const exactRequest = "Crea una actividad llamada “TEST – Agente CRM”, vinculada a la oportunidad existente “Clinica Demo Test”, con fecha 07/11/2026 y nota “Prueba del flujo agente-CRM”. Revisa la propuesta sin guardar aún.";
  const openedExactChat = await page.request.post(`${webOrigin}/api/agents/${encodeURIComponent(agentId)}/chat`, {
    headers: originHeaders,
    data: {},
  });
  assert.equal(openedExactChat.status(), 200, "open the isolated chat for the exact intent regression");
  const exactActivitiesBeforeRequest = await page.request.get(
    `${webOrigin}/api/activities?opportunityId=${encodeURIComponent(exactRoutingOpportunity.id)}`,
  );
  assert.equal(exactActivitiesBeforeRequest.status(), 200);
  const exactInitialRows = await exactActivitiesBeforeRequest.json() as Array<{ title: string }>;
  assert.ok(!exactInitialRows.some((activity) => activity.title === "TEST – Agente CRM"));
  const exactMessageResponse = await page.request.post(
    `${webOrigin}/api/agents/${encodeURIComponent(agentId)}/chat/messages`,
    {
      headers: originHeaders,
      data: { content: exactRequest },
    },
  );
  assert.equal(exactMessageResponse.status(), 200, "the server routes the exact activity request without an OpenAI call");
  const exactMessageBody = await exactMessageResponse.json() as {
    assistantMessage?: { id?: string; content?: string; status?: string };
  };
  const exactAssistantContent = exactMessageBody.assistantMessage?.content ?? "";
  const exactAssistantId = exactMessageBody.assistantMessage?.id ?? "";
  assert.equal(exactMessageBody.assistantMessage?.status, "complete");
  const exactDraftMatch = /<NEXTFORM_ACTIVITY_DRAFT>([\s\S]+?)<\/NEXTFORM_ACTIVITY_DRAFT>/.exec(exactAssistantContent);
  assert.ok(exactDraftMatch, "the API returns an activity proposal rather than an opportunity proposal");
  const exactDraft = JSON.parse(exactDraftMatch[1]!) as Record<string, unknown>;
  assert.equal(exactDraft.title, "TEST – Agente CRM");
  assert.equal(exactDraft.description, "Prueba del flujo agente-CRM");
  assert.equal(exactDraft.dueDate, "2026-11-07");
  assert.equal(exactDraft.opportunityId, exactRoutingOpportunity.id);
  assert.doesNotMatch(exactAssistantContent, /NEXTFORM_OPPORTUNITY_DRAFT|azienda|esigenza|company|need/i);
  const exactActivitiesAfterProposal = await page.request.get(
    `${webOrigin}/api/activities?opportunityId=${encodeURIComponent(exactRoutingOpportunity.id)}`,
  );
  const exactRowsAfterProposal = await exactActivitiesAfterProposal.json() as Array<{ title: string }>;
  assert.ok(!exactRowsAfterProposal.some((activity) => activity.title === "TEST – Agente CRM"),
    "the real chat endpoint stores a proposal but does not persist a CRM activity");
  const exactThreadResponse = await page.request.get(`${webOrigin}/api/agents/${encodeURIComponent(agentId)}/chat`);
  assert.equal(exactThreadResponse.status(), 200);
  const exactThread = await exactThreadResponse.json() as {
    messages?: Array<{ id: string; role: string; content: string; status: string; createdAt: string; opportunityId: null; clientId: null }>;
  };
  const exactThreadMessages = exactThread.messages ?? [];
  assert.ok(exactThreadMessages.some((message) => message.id === exactAssistantId && message.content === exactAssistantContent),
    "the activity proposal remains in the persistent chat history");

  const chatUrl = `${webOrigin}/agents/${encodeURIComponent(agentId)}/chat?opportunityId=${encodeURIComponent(existingOpportunityId)}`;
  let activeLocale: Locale = "it";
  const updateTargets = {
    leadId: leadUpdateId,
    activityId: activityUpdateId,
    opportunityId: existingOpportunityId,
  };
  let active = makeMessages(activeLocale, updateTargets);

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
  let activityCreateRequests = 0;
  await page.route("**/api/opportunities/*/activities", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    activityCreateRequests += 1;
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
    active = makeMessages(locale, updateTargets);
    const labels = copy[locale];
    mark(`agent chat CRM proposals in ${locale}`);
    const resetLead = await page.request.patch(`${webOrigin}/api/lead-inbox/${leadUpdateId}`, {
      headers: originHeaders,
      data: { status: "in_review" },
    });
    assert.equal(resetLead.status(), 200, `reset lead fixture before ${locale} update`);
    const resetActivity = await page.request.put(`${webOrigin}/api/activities/${activityUpdateId}`, {
      headers: originHeaders,
      data: {
        type: "follow_up",
        title: activityUpdateTitle,
        description: "Isolated activity used only by the agent CRM smoke test.",
        dueDate: new Date().toISOString().slice(0, 10),
        status: "open",
        priority: "normal",
      },
    });
    assert.equal(resetActivity.status(), 200, `reset activity fixture before ${locale} update`);
    await waitForAgentChat(page, chatUrl);
    await setLocale(page, locale);

    const opportunityCards = page.getByTestId("card-agent-opportunity-preview");
    const leadCards = page.getByTestId("card-agent-lead-preview");
    const activityCards = page.getByTestId("card-agent-activity-preview");
    assert.equal(await opportunityCards.count(), 2);
    assert.equal(await leadCards.count(), 3);
    assert.equal(await activityCards.count(), 3);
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
    const opportunityDialog = page.getByRole("dialog");
    await visible(opportunityDialog.getByTestId("button-save-agent-opportunity"));
    const editedOpportunityName = `${active.names.opportunityCreate} reviewed`;
    await opportunityDialog.getByRole("textbox").first().fill(editedOpportunityName);
    const opportunityBeforeCancel = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
    assert.equal(opportunityBeforeCancel.status(), 200);
    const opportunityRowsBeforeCancel = await opportunityBeforeCancel.json() as Array<{ title?: string }>;
    assert.ok(!opportunityRowsBeforeCancel.some((record) =>
      record.title === active.names.opportunityCreate || record.title === editedOpportunityName),
    "editing the agent proposal does not write an opportunity");
    const activitiesBeforeCancel = await page.request.get(`${webOrigin}/api/activities`);
    assert.equal(activitiesBeforeCancel.status(), 200);
    const activityRowsBeforeCancel = await activitiesBeforeCancel.json() as unknown[];
    await opportunityDialog.getByRole("button", { name: /Annulla|Cancelar/ }).click();
    await opportunityDialog.waitFor({ state: "hidden" });
    const opportunitiesAfterCancel = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
    const opportunityRowsAfterCancel = await opportunitiesAfterCancel.json() as Array<{ title?: string }>;
    assert.ok(!opportunityRowsAfterCancel.some((record) =>
      record.title === active.names.opportunityCreate || record.title === editedOpportunityName),
    "canceling the edited proposal leaves the CRM unchanged");
    const activitiesAfterCancel = await page.request.get(`${webOrigin}/api/activities`);
    assert.equal(activitiesAfterCancel.status(), 200);
    assert.equal((await activitiesAfterCancel.json() as unknown[]).length, activityRowsBeforeCancel.length,
      "canceling the proposal creates no follow-up");

    await opportunitySave.click();
    await visible(page.getByRole("dialog").getByTestId("button-save-agent-opportunity"));
    const confirmedDialog = page.getByRole("dialog");
    await confirmedDialog.getByRole("textbox").first().fill(editedOpportunityName);
    const opportunityBeforeConfirm = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
    assert.equal(opportunityBeforeConfirm.status(), 200);
    const opportunityRowsBeforeConfirm = await opportunityBeforeConfirm.json() as Array<{ title?: string }>;
    assert.ok(!opportunityRowsBeforeConfirm.some((record) =>
      record.title === active.names.opportunityCreate || record.title === editedOpportunityName),
      "opening the editable preview does not write an opportunity");
    const activitiesBeforeConfirm = await page.request.get(`${webOrigin}/api/activities`);
    assert.equal(activitiesBeforeConfirm.status(), 200);
    const activityRowsBeforeConfirmCount = (await activitiesBeforeConfirm.json() as unknown[]).length;
    await confirmedDialog.getByTestId("button-save-agent-opportunity").click();
    await page.getByText(labels.opportunityToast, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    await visible(opportunityCard.getByText(locale === "it" ? "Salvata nel CRM" : "Guardada en el CRM"));
    const confirmedOpportunities = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
    assert.equal(confirmedOpportunities.status(), 200);
    const confirmedRows = await confirmedOpportunities.json() as Array<{ id: string; title?: string }>;
    const savedOpportunity = confirmedRows.find((record) => record.title === editedOpportunityName);
    assert.ok(savedOpportunity?.id, "confirmation saves the agent-edited value");
    assert.ok(!confirmedRows.some((record) => record.title === active.names.opportunityCreate),
      "the original suggestion is not saved instead of the edited value");
    const followUpsForOpportunity = await page.request.get(
      `${webOrigin}/api/activities?opportunityId=${encodeURIComponent(savedOpportunity.id)}`,
    );
    assert.equal(followUpsForOpportunity.status(), 200);
    assert.deepEqual(await followUpsForOpportunity.json(), [],
      "confirming an opportunity proposal does not silently create a follow-up");
    const activityRowsAfterConfirm = await page.request.get(`${webOrigin}/api/activities`);
    assert.equal(activityRowsAfterConfirm.status(), 200);
    assert.equal((await activityRowsAfterConfirm.json() as unknown[]).length, activityRowsBeforeConfirmCount,
      "opportunity confirmation creates no follow-up activity");

    const duplicateOpportunityCard = opportunityCards.nth(1);
    await duplicateOpportunityCard.getByTestId("button-save-agent-opportunity").click();
    const duplicateOpportunityDialog = page.getByRole("dialog");
    await duplicateOpportunityDialog.getByTestId("button-save-agent-opportunity").click();
    const opportunityError = duplicateOpportunityDialog.getByTestId("text-agent-opportunity-error");
    await visible(opportunityError);
    assert.equal((await opportunityError.innerText()).trim(), labels.opportunityDuplicate);
    await duplicateOpportunityDialog.getByTestId("button-open-duplicate-agent-opportunity").click();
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
    const leadRows = Array.isArray(leadBody) ? leadBody as Array<{ id: string; email?: string | null; opportunityId?: string | null }> : [];
    const savedLead = leadRows.find((row) => row.email === active.names.leadCreateEmail);
    assert.ok(savedLead?.id, "the retry creates the lead in the isolated database");
    assert.equal(savedLead.opportunityId, existingOpportunityId, "the confirmed lead is linked to the indicated opportunity");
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

    const leadUpdateCard = page.getByTestId("card-agent-lead-preview").nth(2);
    const leadUpdateTarget = leadUpdateCard.getByTestId("select-agent-lead-target");
    await leadUpdateTarget.waitFor({ state: "visible", timeout: 15_000 });
    if (locale === "it") {
      assert.equal(await leadUpdateTarget.inputValue(), "",
        "an ambiguous update draft must not guess the target lead");
      assert.equal(await leadUpdateCard.getByTestId("button-save-agent-lead").isDisabled(), true,
        "the user must select a target before confirming the update");
    } else {
      assert.equal(await leadUpdateTarget.inputValue(), leadUpdateId,
        "a clear linked lead is preselected");
    }
    await leadUpdateTarget.selectOption(leadUpdateId);
    const leadBeforeUpdate = await page.request.get(`${webOrigin}/api/lead-inbox`);
    const leadRowsBeforeUpdate = await leadBeforeUpdate.json() as Array<{ id: string; status: string }>;
    assert.equal(leadRowsBeforeUpdate.find((row) => row.id === leadUpdateId)?.status, "in_review",
      "the update proposal has not written before explicit confirmation");
    await leadUpdateCard.getByTestId("button-save-agent-lead").click();
    await page.getByText(labels.leadUpdated, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    const leadAfterUpdate = await page.request.get(`${webOrigin}/api/lead-inbox`);
    const leadRowsAfterUpdate = await leadAfterUpdate.json() as Array<{ id: string; status: string }>;
    assert.equal(leadRowsAfterUpdate.find((row) => row.id === leadUpdateId)?.status,
      locale === "it" ? "qualified" : "to_verify", "confirmed lead update persists");

    const activityCard = page.getByTestId("card-agent-activity-preview").nth(0);
    const linkedOpportunityField = activityCard.getByTestId("input-agent-activity-opportunity");
    await visible(linkedOpportunityField);
    assert.equal(await linkedOpportunityField.inputValue(), existingOpportunityTitle,
      "activity creation inherits the opportunity already linked to this chat");
    const dueDate = await activityCard.getByTestId("input-agent-activity-due-date").inputValue();
    assert.match(dueDate, /^\d{4}-\d{2}-\d{2}$/, "activity date is prefilled");
    assert.equal(await activityCard.getByTestId("input-agent-activity-title").inputValue(), active.names.activityTitle);
    await activityCard.getByTestId("button-save-agent-activity").click();
    const activityError = activityCard.getByTestId("text-agent-activity-error");
    await visible(activityError);
    assert.equal((await activityError.innerText()).trim(), labels.activityError);
    assert.equal(await activityCard.getByTestId("input-agent-activity-title").inputValue(), active.names.activityTitle);
    assert.equal(await linkedOpportunityField.inputValue(), existingOpportunityTitle);
    assert.equal(await activityCard.getByTestId("badge-agent-activity-status").innerText(), labels.activityPending,
      "a failed save leaves the activity proposal pending confirmation");
    assert.equal(await activityCard.getByTestId("text-agent-activity-saved").count(), 0,
      "a failed save must not show a success state");
    await activityCard.getByTestId("button-save-agent-activity").click();
    await page.getByText(labels.activityToast, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    await visible(activityCard.getByTestId("text-agent-activity-saved"));
    assert.equal(await activityCard.getByTestId("badge-agent-activity-status").innerText(), labels.activitySavedBadge,
      "successful save replaces the pending badge with a saved state");
    assert.equal(await activityCard.getByTestId("text-agent-activity-saved").innerText(),
      `${labels.activitySaved}: ${active.names.activityTitle}`);
    assert.equal(await activityCard.getByText(labels.activityPending, { exact: true }).count(), 0,
      "successful save removes the pending-confirmation label");
    const openSavedActivityOpportunity = activityCard.getByTestId("button-open-agent-activity-opportunity");
    await visible(openSavedActivityOpportunity);
    assert.equal((await openSavedActivityOpportunity.innerText()).trim(), labels.openActivityOpportunity,
      "the saved activity retains a link to its opportunity");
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

    const activityUpdateCard = page.getByTestId("card-agent-activity-preview").nth(2);
    const activityUpdateTarget = activityUpdateCard.getByTestId("select-agent-activity-target");
    await activityUpdateTarget.waitFor({ state: "visible", timeout: 15_000 });
    await activityUpdateTarget.selectOption(activityUpdateId);
    const activitiesBeforeUpdate = await page.request.get(
      `${webOrigin}/api/activities?opportunityId=${encodeURIComponent(existingOpportunityId)}`,
    );
    const activityRowsBeforeUpdate = await activitiesBeforeUpdate.json() as Array<{ id: string; status: string }>;
    assert.equal(activityRowsBeforeUpdate.find((row) => row.id === activityUpdateId)?.status, "open",
      "the update proposal has not written before explicit confirmation");
    await activityUpdateCard.getByTestId("button-save-agent-activity").click();
    await page.getByText(labels.activityUpdated, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    const activitiesAfterUpdate = await page.request.get(
      `${webOrigin}/api/activities?opportunityId=${encodeURIComponent(existingOpportunityId)}`,
    );
    const activityRowsAfterUpdate = await activitiesAfterUpdate.json() as Array<{ id: string; status: string }>;
    assert.equal(activityRowsAfterUpdate.find((row) => row.id === activityUpdateId)?.status,
      "completed", "confirmed activity update persists");

    const duplicateActivityCard = page.getByTestId("card-agent-activity-preview").nth(1);
    assert.equal(
      await duplicateActivityCard.getByTestId("input-agent-activity-opportunity").inputValue(),
      existingOpportunityTitle,
      "duplicate activity proposal remains linked to the current opportunity",
    );
    await duplicateActivityCard.getByTestId("button-save-agent-activity").click();
    const duplicateActivityError = duplicateActivityCard.getByTestId("text-agent-activity-error");
    await visible(duplicateActivityError);
    assert.equal((await duplicateActivityError.innerText()).trim(), labels.activityDuplicate);
    await duplicateActivityCard.getByTestId("button-open-agent-activity-duplicate").click();
    await page.waitForURL("**/opportunities?open=*");
    assert.equal(new URL(page.url()).searchParams.get("open"), existingOpportunityId);
  }

  mark("existing agent baseline activity proposal capability in IT/ES");
  await setLocale(page, "it");
  await page.goto(`${webOrigin}/agents`);
  const agentListItem = page.getByTestId(`item-agent-${agentId}`);
  await visible(agentListItem);
  await agentListItem.click();
  await page.locator("summary").filter({ hasText: "Permessi e strumenti" }).click();
  const activityCapability = page.getByTestId("checkbox-agent-action-crm.activity.create");
  await visible(activityCapability);
  assert.equal(await activityCapability.isChecked(), true,
    "the existing agent's safe activity proposal capability is enabled by default");
  assert.equal(await activityCapability.isDisabled(), true,
    "the always-available proposal capability is explicit rather than hidden/configurable");
  await visible(page.getByText(
    "La proposta di attività CRM è sempre disponibile. Il salvataggio resta manuale e richiede conferma.",
    { exact: true },
  ));
  await setLocale(page, "es");
  await visible(page.getByText(
    "La propuesta de actividad CRM siempre está disponible. El guardado sigue siendo manual y requiere confirmación.",
    { exact: true },
  ));
  active.messages = exactThreadMessages;
  await page.goto(`${webOrigin}/agents/${encodeURIComponent(agentId)}/chat`);
  const exactCard = page.getByTestId("card-agent-activity-preview");
  await visible(exactCard);
  assert.equal(
    await exactCard.getByTestId("input-agent-activity-title").inputValue(),
    "TEST – Agente CRM",
  );
  assert.equal(
    await exactCard.getByTestId("input-agent-activity-due-date").inputValue(),
    "2026-11-07",
    "07/11/2026 is interpreted as 7 November",
  );
  assert.equal(
    await exactCard.getByTestId("input-agent-activity-description").inputValue(),
    "Prueba del flujo agente-CRM",
  );
  const exactOpportunitySelect = exactCard.getByTestId("select-agent-activity-opportunity");
  await exactOpportunitySelect.waitFor({ state: "visible", timeout: 15_000 });
  for (let attempt = 0; attempt < 30 && await exactOpportunitySelect.inputValue() !== exactRoutingOpportunity.id; attempt += 1) {
    await page.waitForTimeout(100);
  }
  assert.equal(await exactOpportunitySelect.inputValue(), exactRoutingOpportunity.id,
    "the server-resolved opportunity is preselected in the editable preview");
  const assistantText = await page.getByTestId(`text-message-content-${exactAssistantId}`).innerText();
  assert.doesNotMatch(assistantText, /azienda|esigenza|company|need/i,
    "the explicit activity request must not ask for opportunity-only fields");
  assert.doesNotMatch(assistantText, /NEXTFORM_/,
    "proposal metadata remains hidden from the conversation");
  const exactActivitiesBeforeResponse = await page.request.get(
    `${webOrigin}/api/activities?opportunityId=${encodeURIComponent(exactRoutingOpportunity.id)}`,
  );
  assert.equal(exactActivitiesBeforeResponse.status(), 200);
  const exactRowsBefore = await exactActivitiesBeforeResponse.json() as Array<{ title: string }>;
  assert.ok(!exactRowsBefore.some((activity) => activity.title === "TEST – Agente CRM"),
    "showing the exact activity proposal does not write CRM data");
  const exactPostCount = activityCreateRequests;
  assert.equal(await exactCard.getByTestId("button-save-agent-activity").isDisabled(), false);
  await exactCard.getByTestId("button-save-agent-activity").click();
  await page.getByText(copy.es.activityToast, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
  assert.equal(activityCreateRequests, exactPostCount + 1,
    "the activity API is called only after explicit confirmation");
  const exactActivitiesAfterResponse = await page.request.get(
    `${webOrigin}/api/activities?opportunityId=${encodeURIComponent(exactRoutingOpportunity.id)}`,
  );
  const exactRowsAfter = await exactActivitiesAfterResponse.json() as Array<{
    title: string; dueDate: string; description: string; opportunityId: string;
  }>;
  const savedExactActivity = exactRowsAfter.find((activity) => activity.title === "TEST – Agente CRM");
  assert.ok(savedExactActivity, "the confirmed activity persists in the isolated database");
  assert.equal(savedExactActivity.dueDate.slice(0, 10), "2026-11-07");
  assert.equal(savedExactActivity.description, "Prueba del flujo agente-CRM");
  assert.equal(savedExactActivity.opportunityId, exactRoutingOpportunity.id);
  assert.equal(await exactCard.getByTestId("badge-agent-activity-status").innerText(), copy.es.activitySavedBadge,
    "the exact Spanish proposal transitions to the saved badge");
  assert.equal(await exactCard.getByText(copy.es.activityPending, { exact: true }).count(), 0,
    "the exact saved proposal no longer says it is pending");
  await visible(exactCard.getByTestId("text-agent-activity-saved"));
  await exactCard.getByTestId("button-open-agent-activity-opportunity").click();
  await page.waitForURL("**/opportunities?open=*");
  assert.equal(new URL(page.url()).searchParams.get("open"), exactRoutingOpportunity.id,
    "the saved activity card still opens its linked opportunity");
}
