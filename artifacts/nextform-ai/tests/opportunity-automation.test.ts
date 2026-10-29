import assert from 'node:assert/strict';
import { dateAfterLocalDays, getStageGuidance, localDateText, type OpportunityStage } from '../src/lib/opportunity-automation';

const stages: OpportunityStage[] = [
  'new', 'qualified', 'contact_due', 'conversation',
  'proposal_sent', 'negotiation', 'won', 'lost',
];

for (const stage of stages) {
  const guidance = getStageGuidance(stage);
  assert.ok(guidance.nextAction[0].length > 0);
  assert.ok(guidance.nextAction[1].length > 0);
  assert.ok(guidance.probability >= 0 && guidance.probability <= 100);
  assert.ok(Number.isInteger(guidance.daysUntil) && guidance.daysUntil >= 0);
}

const localMidnight = new Date(2026, 0, 31, 23, 45);
assert.equal(localDateText(localMidnight), '2026-01-31');
assert.equal(dateAfterLocalDays(2, localMidnight), '2026-02-02');

console.info('PASS: CRM stage guidance is bilingual, bounded, and uses local calendar dates');
