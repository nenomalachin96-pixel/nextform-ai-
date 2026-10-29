import type { OpportunityStage } from './opportunity-automation';

export type AgentOpportunityDraft = {
  companyName: string;
  contact?: string;
  need?: string;
  service?: string;
  source?: string;
  status?: OpportunityStage;
  estimatedValue?: number;
  probability?: number;
  nextAction?: string;
  nextActionDate?: string;
};

const markerPattern = /<NEXTFORM_OPPORTUNITY_DRAFT>([\s\S]*?)<\/NEXTFORM_OPPORTUNITY_DRAFT>/i;
const stripMarkerPattern = /<NEXTFORM_OPPORTUNITY_DRAFT>[\s\S]*?(?:<\/NEXTFORM_OPPORTUNITY_DRAFT>|$)/gi;

function optionalText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim().slice(0, maxLength);
  return text || undefined;
}

function validCalendarDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? value
    : undefined;
}

export function parseAgentOpportunityDraft(content: string): AgentOpportunityDraft | null {
  const match = markerPattern.exec(content);
  if (!match) return null;
  try {
    const raw: unknown = JSON.parse(match[1]);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const data = raw as Record<string, unknown>;
    const companyName = optionalText(data.companyName, 200);
    if (!companyName) return null;
    const validStages: OpportunityStage[] = [
      'new', 'qualified', 'contact_due', 'conversation',
      'proposal_sent', 'negotiation', 'won', 'lost',
    ];
    const status = typeof data.status === 'string' && validStages.includes(data.status as OpportunityStage)
      ? data.status as OpportunityStage
      : undefined;

    const estimatedValue = typeof data.estimatedValue === 'number' &&
      Number.isFinite(data.estimatedValue) && data.estimatedValue >= 0 && data.estimatedValue <= 1_000_000_000
      ? data.estimatedValue
      : undefined;
    const probability = typeof data.probability === 'number' &&
      Number.isInteger(data.probability) && data.probability >= 0 && data.probability <= 100
      ? data.probability
      : undefined;
    const draft: AgentOpportunityDraft = {
      companyName,
      contact: optionalText(data.contact, 500),
      need: optionalText(data.need, 10_000),
      service: optionalText(data.service, 3_000),
      source: optionalText(data.source, 2_000),
      status,
      estimatedValue,
      probability,
      nextAction: optionalText(data.nextAction, 2_000),
      nextActionDate: validCalendarDate(data.nextActionDate),
    };
    return draft.contact || draft.need || draft.service || estimatedValue !== undefined ||
      draft.source || status || probability !== undefined || draft.nextAction || draft.nextActionDate
      ? draft
      : null;
  } catch {
    return null;
  }
}

export function visibleAgentMessage(content: string): string {
  return content.replace(stripMarkerPattern, '').trim();
}
