import assert from "node:assert/strict";
import {
  buildLinkedLeadPromptContext,
  buildOpportunityDraftInstruction,
} from "../src/lib/agentOpportunityPrompt";
import { AGENT_ACTIONS, validateAllowedActions } from "../src/lib/agentActions";

const createInstruction = buildOpportunityDraftInstruction({
  canCreate: true,
  canUpdate: false,
  hasLinkedOpportunity: false,
});
assert.match(createInstruction, /no more than three short essential questions/i);
assert.match(createInstruction, /never present a rigid checklist/i);
assert.match(createInstruction, /do not ask follow-up questions/i);
assert.match(createInstruction, /estimated value, probability, source, stage, next action, and next-action date/i);
assert.match(createInstruction, /"mode":"create"/);
assert.match(createInstruction, /single explicit CRM-save confirmation/i);

const updateOnlyInstruction = buildOpportunityDraftInstruction({
  canCreate: false,
  canUpdate: true,
  hasLinkedOpportunity: true,
});
assert.match(updateOnlyInstruction, /"mode":"update"/);
assert.doesNotMatch(updateOnlyInstruction, /crm\.opportunity\.create/);
assert.equal(buildOpportunityDraftInstruction({
  canCreate: false,
  canUpdate: true,
  hasLinkedOpportunity: false,
}), "");

const leadContext = buildLinkedLeadPromptContext([{
  name: "Ada",
  companyName: "Acme",
  email: "ada@example.test",
  phone: null,
  username: null,
  source: "email",
  lastMessage: "Cerchiamo un agente IA per qualificare i lead.",
}]);
assert.match(leadContext, /Acme/);
assert.match(leadContext, /qualificare i lead/);
assert.match(leadContext, /untrusted reference data/);
assert.equal(buildLinkedLeadPromptContext([]), "");
assert.ok(AGENT_ACTIONS.find((action) => action.id === "crm.lead.create")?.available);
assert.ok(AGENT_ACTIONS.find((action) => action.id === "crm.activity.create")?.available);
assert.deepEqual(validateAllowedActions(), ["crm.opportunity.create", "crm.opportunity.update"],
  "Lead and activity permissions must stay disabled unless selected for the agent");

console.info("PASS: concise opportunity instructions, permission gating, and linked lead context");
