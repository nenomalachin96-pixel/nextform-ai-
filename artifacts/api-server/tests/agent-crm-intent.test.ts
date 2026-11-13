import assert from "node:assert/strict";
import { agentChatAllowedActions } from "../src/lib/agentActions";
import {
  buildExplicitActivityLocalResponse,
  buildExplicitActivityRouteInstruction,
  detectExplicitCrmIntent,
  enforceExplicitActivityRoute,
  extractCompleteExplicitActivityDraft,
  resolveActivityOpportunity,
} from "../src/lib/agentCrmIntent";

const request = "Create an activity called “TEST – Agente CRM”, linked to the existing opportunity “Clinica Demo Test”, due 07/11/2026, with the note “Prueba del flujo agente-CRM”. Review the proposal without saving yet.";
const opportunity = { id: "isolated-opportunity-1", title: "Clinica Demo Test" };

assert.equal(detectExplicitCrmIntent(request), "activity",
  "the explicitly requested activity wins over opportunity link context");

const resolution = resolveActivityOpportunity(request, [opportunity]);
assert.deepEqual(resolution, { status: "matched", opportunity });

const legacyAgentActions = agentChatAllowedActions(undefined);
assert.ok(legacyAgentActions.includes("crm.activity.create"),
  "agents without stored permissions retain the legacy activity proposal capability");
assert.ok(!agentChatAllowedActions([]).includes("crm.activity.create"),
  "an explicit empty permission list cannot regain activity proposal capability");
assert.ok(!agentChatAllowedActions(["crm.opportunity.create"]).includes("crm.activity.create"),
  "an explicit limited permission list cannot regain activity proposal capability");
assert.deepEqual(agentChatAllowedActions(["crm.activity.create"]), ["crm.activity.create"],
  "an explicit activity grant stays scoped to that action");
const route = { resolution, canCreateActivity: legacyAgentActions.includes("crm.activity.create") };
const instruction = buildExplicitActivityRouteInstruction(route);
assert.match(instruction, /requested record type is an ACTIVITY/i);
assert.match(instruction, /Do not ask for company name, commercial need/i);
assert.match(instruction, /isolated-opportunity-1/);

const draft = extractCompleteExplicitActivityDraft(request, resolution);
assert.deepEqual(draft, {
  type: "follow_up",
  title: "TEST – Agente CRM",
  description: "Prueba del flujo agente-CRM",
  dueDate: "2026-11-07",
  priority: "normal",
  opportunityId: "isolated-opportunity-1",
});

const localProposal = buildExplicitActivityLocalResponse(request, route);
assert.ok(localProposal);
assert.match(localProposal, /proposta di attività/i);
assert.doesNotMatch(localProposal, /company|need|opportunità creata/i);
const marker = /<NEXTFORM_ACTIVITY_DRAFT>([\s\S]+?)<\/NEXTFORM_ACTIVITY_DRAFT>/.exec(localProposal);
assert.ok(marker);
const proposed = JSON.parse(marker[1]!) as Record<string, unknown>;
assert.equal(proposed.title, "TEST – Agente CRM");
assert.equal(proposed.description, "Prueba del flujo agente-CRM");
assert.equal(proposed.dueDate, "2026-11-07");
assert.equal(proposed.opportunityId, opportunity.id);
assert.equal(proposed.mode, undefined, "the preview is a proposal, not a write instruction");
assert.equal(localProposal.includes("salvata"), true, "the user is told nothing has been saved");

for (const allowedActions of [[], ["crm.opportunity.create"]]) {
  const deniedRoute = {
    resolution,
    canCreateActivity: agentChatAllowedActions(allowedActions).includes("crm.activity.create"),
  };
  assert.equal(deniedRoute.canCreateActivity, false);
  assert.match(buildExplicitActivityLocalResponse(request, deniedRoute) ?? "", /non è abilitata/i);
}

const wrongModelAnswer = [
  "Qual è l’azienda e qual è l’esigenza?",
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"companyName":"Clinica Demo Test","need":"Automazione"}</NEXTFORM_OPPORTUNITY_DRAFT>',
].join("\n");
const enforced = enforceExplicitActivityRoute(wrongModelAnswer, route);
assert.doesNotMatch(enforced, /NEXTFORM_OPPORTUNITY_DRAFT/);
assert.doesNotMatch(enforced, /companyName|need/);

const ambiguous = resolveActivityOpportunity(request, [
  opportunity,
  { id: "isolated-opportunity-2", title: "Clinica Demo Test" },
]);
assert.equal(ambiguous.status, "ambiguous");
const ambiguousRoute = { resolution: ambiguous, canCreateActivity: true };
const clarification = buildExplicitActivityLocalResponse(request, ambiguousRoute);
assert.match(clarification ?? "", /Quale opportunità vuoi collegare\?/);
assert.match(clarification ?? "", /Clinica Demo Test/);
assert.doesNotMatch(enforceExplicitActivityRoute(localProposal, ambiguousRoute), /NEXTFORM_.*_DRAFT/);

const missingOpportunity = resolveActivityOpportunity(request, []);
assert.equal(missingOpportunity.status, "not_found");
assert.match(
  buildExplicitActivityLocalResponse(request, { resolution: missingOpportunity, canCreateActivity: true }) ?? "",
  /Quale opportunità esistente vuoi collegare\?/,
);

const spanishRequest = "Crea una actividad llamada “TEST – Agente CRM”, vinculada a la oportunidad existente “Clinica Demo Test”, vencimiento 07/11/2026, nota “Prueba del flujo agente-CRM”. Revisa la propuesta sin guardarla.";
assert.equal(detectExplicitCrmIntent(spanishRequest), "activity");
const spanishRoute = {
  resolution: resolveActivityOpportunity(spanishRequest, [opportunity]),
  canCreateActivity: true,
};
assert.match(buildExplicitActivityLocalResponse(spanishRequest, spanishRoute) ?? "", /propuesta de actividad/i);
assert.equal(
  extractCompleteExplicitActivityDraft(spanishRequest, spanishRoute.resolution)?.dueDate,
  "2026-11-07",
  "Spanish day/month dates use the same unambiguous calendar conversion",
);
const screenshotRequest = "Crea una actividad llamada “TEST – Agente CRM”, vinculada a la oportunidad existente “Clinica Demo Test”, con fecha 07/11/2026 y nota “Prueba del flujo agente-CRM”. Revisa la propuesta sin guardar aún.";
const screenshotResolution = resolveActivityOpportunity(screenshotRequest, [opportunity]);
const screenshotDraft = extractCompleteExplicitActivityDraft(screenshotRequest, screenshotResolution);
assert.equal(screenshotDraft?.title, "TEST – Agente CRM");
assert.equal(screenshotDraft?.dueDate, "2026-11-07",
  "the reported Spanish phrasing with fecha is parsed as a day/month date");
assert.equal(screenshotDraft?.opportunityId, opportunity.id);
assert.equal(screenshotDraft?.description, "Prueba del flujo agente-CRM");

console.info("PASS: exact activity intent wins, named opportunity resolves, bilingual preview is non-writing, and ambiguous links ask for a choice");
