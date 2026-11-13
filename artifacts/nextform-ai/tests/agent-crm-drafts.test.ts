import assert from 'node:assert/strict';
import {
  buildAgentLeadUpdatePayload,
  missingAgentLeadFields,
  parseAgentActivityDraft,
  parseAgentLeadDraft,
  resolveAgentActivityOpportunityId,
  visibleAgentMessage,
} from '../src/lib/agent-crm-drafts';
import type { LeadInboxItem } from '@workspace/api-client-react';
import { duplicateRecordIdFromError } from '../src/lib/quick-action-matching';
import { resolveAgentChatActions } from '../src/lib/agent-action-permissions';

assert.deepEqual(resolveAgentChatActions(undefined), [
  'crm.opportunity.create',
  'crm.opportunity.update',
  'crm.activity.create',
], 'legacy agents without an allowlist retain their prior chat capabilities');
assert.deepEqual(resolveAgentChatActions(null), [
  'crm.opportunity.create',
  'crm.opportunity.update',
  'crm.activity.create',
], 'legacy null permissions keep the compatible defaults');
assert.deepEqual(resolveAgentChatActions([]), [],
  'an explicit empty allowlist remains empty in the chat UI');
assert.deepEqual(resolveAgentChatActions(['crm.lead.create']), ['crm.lead.create'],
  'the UI does not add activity creation to explicit permissions');

const naturalLead = parseAgentLeadDraft([
  'Preparo la bozza per il contatto di Acme.',
  '<NEXTFORM_LEAD_DRAFT>{"name":"Ada Rossi","companyName":"Acme","email":"ada@example.test","originalMessage":"Richiede una demo per qualificare i lead.","source":"email"}</NEXTFORM_LEAD_DRAFT>',
].join('\n'));
assert.ok(naturalLead);
assert.deepEqual(missingAgentLeadFields(naturalLead), []);
assert.equal(naturalLead.companyName, 'Acme');
assert.equal(naturalLead.source, 'email');

const partialLead = parseAgentLeadDraft(
  '<NEXTFORM_LEAD_DRAFT>{"name":"Ada Rossi","companyName":"Acme","originalMessage":"Richiede una demo."}</NEXTFORM_LEAD_DRAFT>',
);
assert.ok(partialLead);
assert.deepEqual(missingAgentLeadFields(partialLead), ['identity'],
  'A partial lead without a real contact channel cannot be saved');
assert.deepEqual(missingAgentLeadFields({ name: '', originalMessage: '' }), ['name', 'identity', 'message']);

const naturalActivity = parseAgentActivityDraft(
  'Chiamo domani per aggiornare il referente.\n<NEXTFORM_ACTIVITY_DRAFT>{"type":"call","title":"Chiamare Acme","description":"Aggiornamento proposta","dueDate":"2026-11-04","priority":"high"}</NEXTFORM_ACTIVITY_DRAFT>',
);
assert.deepEqual(naturalActivity, {
  mode: 'create',
  activityId: undefined,
  opportunityId: undefined,
  changedFields: ['type', 'title', 'description', 'dueDate', 'priority'],
  type: 'call',
  title: 'Chiamare Acme',
  description: 'Aggiornamento proposta',
  dueDate: '2026-11-04',
  priority: 'high',
  status: undefined,
});
assert.equal(parseAgentActivityDraft('<NEXTFORM_ACTIVITY_DRAFT>{"title":""}</NEXTFORM_ACTIVITY_DRAFT>'), null);
assert.equal(parseAgentActivityDraft('<NEXTFORM_ACTIVITY_DRAFT>{"title":"Chiamare","dueDate":"2026-02-30"}</NEXTFORM_ACTIVITY_DRAFT>')?.dueDate, '');
assert.equal(
  parseAgentActivityDraft('<NEXTFORM_ACTIVITY_DRAFT>{"title":"TEST","opportunityId":"opp-owned"}</NEXTFORM_ACTIVITY_DRAFT>')?.opportunityId,
  'opp-owned',
  'the activity proposal accepts the server-resolved opportunity id',
);
assert.equal(
  parseAgentActivityDraft('<NEXTFORM_ACTIVITY_DRAFT>{"mode":"update","activityId":"activity-test","opportunityId":"must-not-relink"}</NEXTFORM_ACTIVITY_DRAFT>')?.opportunityId,
  undefined,
  'activity updates cannot change their existing opportunity link',
);

const leadForUpdate = {
  id: 'lead-test',
  name: 'Ada Rossi',
  companyName: 'Acme',
  email: 'ada@example.test',
  phone: null,
  username: null,
  status: 'in_review',
  assignedTo: null,
  clientId: null,
  opportunityId: null,
  source: 'manual',
  receivedAt: new Date().toISOString(),
  sourceUrl: null,
  collectedAt: null,
  sector: null,
  location: null,
  leadScore: null,
  originalMessage: 'Messaggio originale',
  lastSource: 'manual',
  lastMessage: 'Messaggio originale',
  lastMessageAt: new Date().toISOString(),
  messageCount: 1,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
} as LeadInboxItem;
const leadUpdate = parseAgentLeadDraft(
  '<NEXTFORM_LEAD_DRAFT>{"mode":"update","leadId":"lead-test","status":"qualified","assignedTo":"Stefano"}</NEXTFORM_LEAD_DRAFT>',
);
assert.ok(leadUpdate);
assert.deepEqual(missingAgentLeadFields(leadUpdate), [], 'an identified update needs no create-only fields');
assert.deepEqual(buildAgentLeadUpdatePayload(leadUpdate, leadForUpdate), {
  status: 'qualified',
  assignedTo: 'Stefano',
});
assert.deepEqual(buildAgentLeadUpdatePayload({ ...leadUpdate, status: 'in_review', assignedTo: undefined }, leadForUpdate), {},
  'restoring the original fields yields no update request');
const untargetedLeadUpdate = parseAgentLeadDraft(
  '<NEXTFORM_LEAD_DRAFT>{"mode":"update","status":"qualified"}</NEXTFORM_LEAD_DRAFT>',
);
assert.equal(untargetedLeadUpdate?.mode, 'update');
assert.equal(untargetedLeadUpdate?.leadId, undefined,
  'the UI can require explicit target selection when the user did not identify one');
assert.deepEqual(missingAgentLeadFields(untargetedLeadUpdate!), [],
  'lead target selection is handled by the editable confirmation card');

const activityUpdate = parseAgentActivityDraft(
  '<NEXTFORM_ACTIVITY_DRAFT>{"mode":"update","activityId":"activity-test","status":"completed"}</NEXTFORM_ACTIVITY_DRAFT>',
);
assert.equal(activityUpdate?.mode, 'update');
assert.equal(activityUpdate?.activityId, 'activity-test');
assert.deepEqual(activityUpdate?.changedFields, ['status']);

assert.equal(resolveAgentActivityOpportunityId('opportunity-linked', 'other'), 'opportunity-linked');
assert.equal(resolveAgentActivityOpportunityId(undefined, 'selected-opportunity'), 'selected-opportunity');
assert.equal(resolveAgentActivityOpportunityId(undefined, undefined), '');
assert.equal(visibleAgentMessage([
  'Risposta breve.',
  '<NEXTFORM_LEAD_DRAFT>{"name":"Ada"}</NEXTFORM_LEAD_DRAFT>',
  '<NEXTFORM_ACTIVITY_DRAFT>{"title":"Chiamare"}</NEXTFORM_ACTIVITY_DRAFT>',
].join('\n')), 'Risposta breve.');

assert.equal(duplicateRecordIdFromError({
  data: { error: 'DUPLICATE', existingRecordId: 'existing-activity' },
}), 'existing-activity');
assert.equal(duplicateRecordIdFromError({ data: { error: 'SERVER_ERROR' } }), null);

console.info('PASS: natural and partial CRM drafts, strict linking, metadata hiding, and duplicate handling');
