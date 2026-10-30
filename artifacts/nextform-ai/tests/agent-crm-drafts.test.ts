import assert from 'node:assert/strict';
import {
  missingAgentLeadFields,
  parseAgentActivityDraft,
  parseAgentLeadDraft,
  resolveAgentActivityOpportunityId,
  visibleAgentMessage,
} from '../src/lib/agent-crm-drafts';
import { duplicateRecordIdFromError } from '../src/lib/quick-action-matching';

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
  type: 'call',
  title: 'Chiamare Acme',
  description: 'Aggiornamento proposta',
  dueDate: '2026-11-04',
  priority: 'high',
});
assert.equal(parseAgentActivityDraft('<NEXTFORM_ACTIVITY_DRAFT>{"title":""}</NEXTFORM_ACTIVITY_DRAFT>'), null);
assert.equal(parseAgentActivityDraft('<NEXTFORM_ACTIVITY_DRAFT>{"title":"Chiamare","dueDate":"2026-02-30"}</NEXTFORM_ACTIVITY_DRAFT>')?.dueDate, '');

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
