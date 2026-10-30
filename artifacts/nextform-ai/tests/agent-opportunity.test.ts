import assert from 'node:assert/strict';
import {
  parseAgentOpportunityDraft,
  prepareAgentOpportunityPreview,
  visibleAgentMessage,
} from '../src/lib/agent-opportunity';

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

const naturalReply = [
  'Creo una proposta per Acme, che cerca un agente IA per qualificare i lead.',
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"mode":"create","companyName":"Acme","need":"Qualificare i lead","service":"Agente IA"}</NEXTFORM_OPPORTUNITY_DRAFT>',
].join('\n');
const naturalDraft = parseAgentOpportunityDraft(naturalReply);
assert.equal(naturalDraft?.mode, 'create');
assert.equal(naturalDraft?.companyName, 'Acme');
const preview = prepareAgentOpportunityPreview(naturalDraft, {
  agentTitle: 'Sales',
  language: 'it',
  now: new Date(2026, 9, 30),
});
assert.ok(preview);
assert.equal(preview.companyName, 'Acme');
assert.equal(preview.contact, '');
assert.equal(preview.need, 'Qualificare i lead');
assert.equal(preview.service, 'Agente IA');
assert.equal(preview.estimatedValue, undefined, 'unknown estimated value must stay blank');
assert.equal(preview.status, 'new');
assert.equal(preview.probability, 10);
assert.equal(preview.source, 'Chat agente · Sales');
assert.equal(preview.nextActionDate, '2026-11-01');
assert.equal(preview.defaults.status, true);
assert.equal(preview.defaults.probability, true);
assert.equal(preview.defaults.nextAction, true);
assert.equal(preview.defaults.nextActionDate, true);

assert.equal(parseAgentOpportunityDraft(
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"mode":"create","companyName":"Acme"}</NEXTFORM_OPPORTUNITY_DRAFT>',
), null, 'company-only draft is missing a critical need/service and must not offer a save action');

const linkedClientDraft = parseAgentOpportunityDraft(
  '<NEXTFORM_OPPORTUNITY_DRAFT>{"mode":"create","need":"Automatizzare le richieste commerciali"}</NEXTFORM_OPPORTUNITY_DRAFT>',
  'Cliente vinculado',
);
const linkedClientPreview = prepareAgentOpportunityPreview(linkedClientDraft, {
  agentTitle: 'Sales',
  language: 'es',
  client: { id: 'client-1', title: 'Cliente vinculado', contact: 'Ana Ruiz', source: 'Recomendación' },
  now: new Date(2026, 9, 30),
});
assert.ok(linkedClientPreview);
assert.equal(linkedClientPreview.companyName, 'Cliente vinculado');
assert.equal(linkedClientPreview.contact, 'Ana Ruiz');
assert.equal(linkedClientPreview.source, 'Recomendación');
assert.equal(linkedClientPreview.probability, 10);
assert.equal(linkedClientPreview.nextAction, 'Verificar empresa, necesidad y persona de contacto');
assert.equal(linkedClientPreview.nextActionDate, '2026-11-01');
assert.equal(linkedClientPreview.estimatedValue, undefined);

console.info('PASS: complete natural-language draft, critical-field gating, defaults, linked-client context, and metadata rendering');
