import assert from 'node:assert/strict';
import { parseAgentOpportunityDraft, visibleAgentMessage } from '../src/lib/agent-opportunity';

const content = [
  'Dai dati condivisi emerge un possibile progetto per Acme.',
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"companyName":" Acme S.p.A. ","contact":"Ada Rossi","need":"Qualificare lead","service":"Agenti IA","estimatedValue":12500,"probability":60,"nextAction":"Pianificare una call","nextActionDate":"2026-11-12"}</NEXTFORM_OPPORTUNITY_DRAFT>',
].join('\n');

assert.deepEqual(parseAgentOpportunityDraft(content), {
  companyName: 'Acme S.p.A.',
  contact: 'Ada Rossi',
  need: 'Qualificare lead',
  service: 'Agenti IA',
  source: undefined,
  status: undefined,
  estimatedValue: 12500,
  probability: 60,
  nextAction: 'Pianificare una call',
  nextActionDate: '2026-11-12',
});
assert.equal(visibleAgentMessage(content), 'Dai dati condivisi emerge un possibile progetto per Acme.');
assert.equal(parseAgentOpportunityDraft('Risposta normale senza dati CRM.'), null);
assert.deepEqual(parseAgentOpportunityDraft(
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"companyName":"Acme","contact":"Ada","need":"Automatizzare il supporto","service":"Agenti IA","source":"Referral","estimatedValue":14000,"status":"proposal_sent","probability":65,"nextAction":"Inviare proposta","nextActionDate":"2026-11-12"}</NEXTFORM_OPPORTUNITY_DRAFT>',
), {
  companyName: 'Acme',
  contact: 'Ada',
  need: 'Automatizzare il supporto',
  service: 'Agenti IA',
  source: 'Referral',
  status: 'proposal_sent',
  estimatedValue: 14000,
  probability: 65,
  nextAction: 'Inviare proposta',
  nextActionDate: '2026-11-12',
});
assert.equal(parseAgentOpportunityDraft(
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"companyName":"Acme","source":"Referral","status":"invented_stage"}</NEXTFORM_OPPORTUNITY_DRAFT>',
)?.status, undefined);
assert.equal(parseAgentOpportunityDraft(
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"companyName":"Acme","need":"Qualificare","probability":101,"estimatedValue":-1,"nextActionDate":"2026-02-30"}</NEXTFORM_OPPORTUNITY_DRAFT>',
)?.probability, undefined);
assert.equal(parseAgentOpportunityDraft(
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"companyName":"Acme"}</NEXTFORM_OPPORTUNITY_DRAFT>',
), null);
assert.equal(visibleAgentMessage('Risposta\n<NEXTFORM_OPPORTUNITY_DRAFT>{"incomplete":true}'), 'Risposta');

console.info('PASS: agent opportunity draft validation and hidden metadata rendering');
