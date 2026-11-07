import assert from "node:assert/strict";
import { AGENT_ACTIONS, agentChatAllowedActions, validateAllowedActions } from "../src/lib/agentActions";
import { buildAgentCrmDraftInstruction } from "../src/lib/agentCrmDraftPrompt";

const noPermissions = buildAgentCrmDraftInstruction({
  canCreateLead: false,
  canCreateActivity: false,
});
assert.equal(noPermissions, "");

const leadInstruction = buildAgentCrmDraftInstruction({
  canCreateLead: true,
  canCreateActivity: false,
});
assert.match(leadInstruction, /explicitly asks to create one/i);
assert.match(leadInstruction, /at least one real identity channel/i);
assert.match(leadInstruction, /up to three questions/i);
assert.match(leadInstruction, /single explicit confirmation/i);
assert.doesNotMatch(leadInstruction, /NEXTFORM_ACTIVITY_DRAFT/);

const activityInstruction = buildAgentCrmDraftInstruction({
  canCreateLead: false,
  canCreateActivity: true,
});
assert.match(activityInstruction, /Never invent a title or linked opportunity/i);
assert.match(activityInstruction, /select one/i);
assert.match(activityInstruction, /today's date as safe editable defaults/i);
assert.match(activityInstruction, /single explicit confirmation/i);
assert.doesNotMatch(activityInstruction, /NEXTFORM_LEAD_DRAFT/);

const updateInstruction = buildAgentCrmDraftInstruction({
  canCreateLead: false,
  canUpdateLead: true,
  canCreateActivity: false,
  canUpdateActivity: true,
});
assert.match(updateInstruction, /exact id only when the intended lead is clear/i);
assert.match(updateInstruction, /Do not change the source or original message/i);
assert.match(updateInstruction, /omit leadId/i);
assert.match(updateInstruction, /preview requires an explicit target selection/i);
assert.match(updateInstruction, /linked opportunity activity reference data/i);
assert.match(updateInstruction, /only after explicit confirmation/i);

const enabledActions = AGENT_ACTIONS.filter((action) => action.available);
assert.ok(enabledActions.every((action) => action.requiresConfirmation));
assert.deepEqual(validateAllowedActions(), ["crm.opportunity.create", "crm.opportunity.update"],
  "the stored legacy default remains unchanged");
assert.deepEqual(agentChatAllowedActions([]), ["crm.activity.create"],
  "existing conversational agents get the safe activity-proposal baseline even with an empty stored action list");
assert.deepEqual(agentChatAllowedActions(["crm.lead.create"]), ["crm.lead.create", "crm.activity.create"],
  "the baseline activity proposal is added without granting other CRM actions");
assert.deepEqual(validateAllowedActions(["crm.lead.create", "crm.activity.create"]), [
  "crm.lead.create",
  "crm.activity.create",
]);
assert.deepEqual(validateAllowedActions(["crm.lead.update", "crm.activity.update"]), [
  "crm.lead.update",
  "crm.activity.update",
], "lead and activity update permissions are opt-in");
assert.throws(() => validateAllowedActions(["email.send"]), { code: "AGENT_ACTION_UNAVAILABLE" });

console.info("PASS: lead/activity drafts are permission-gated, concise, and confirmation-required");
