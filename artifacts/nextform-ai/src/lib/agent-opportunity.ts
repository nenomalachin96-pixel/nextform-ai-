import type { OpportunityStage } from './opportunity-automation';
import { dateAfterLocalDays, getStageGuidance } from './opportunity-automation';

export type AgentOpportunityDraft = {
  mode?: 'create' | 'update';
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

export type AgentOpportunityPreview = {
  companyName: string;
  contact: string;
  need: string;
  service: string;
  source: string;
  status: OpportunityStage;
  estimatedValue?: number;
  probability: number;
  nextAction: string;
  nextActionDate: string;
  defaults: {
    source: boolean;
    status: boolean;
    probability: boolean;
    nextAction: boolean;
    nextActionDate: boolean;
  };
};

export type AgentOpportunityClientContext = {
  id: string;
  title: string;
  contact?: string | null;
  source?: string | null;
};

export type AgentOpportunityPreviewOptions = {
  agentTitle: string;
  language: 'it' | 'es';
  client?: AgentOpportunityClientContext;
  now?: Date;
};

const markerPattern = /<NEXTFORM_OPPORTUNITY_DRAFT>([\s\S]*?)<\/NEXTFORM_OPPORTUNITY_DRAFT>/i;
const stripMarkerPattern = /<NEXTFORM_(?:OPPORTUNITY|LEAD|ACTIVITY)_DRAFT>[\s\S]*?(?:<\/NEXTFORM_(?:OPPORTUNITY|LEAD|ACTIVITY)_DRAFT>|$)/gi;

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

export function parseAgentOpportunityDraft(content: string, fallbackCompanyName?: string): AgentOpportunityDraft | null {
  const match = markerPattern.exec(content);
  if (!match) return null;
  try {
    const raw: unknown = JSON.parse(match[1]);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const data = raw as Record<string, unknown>;
    const mode = data.mode === 'create' || data.mode === 'update' ? data.mode : undefined;
    const companyName = optionalText(data.companyName, 200) || optionalText(fallbackCompanyName, 200);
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
      ...(mode ? { mode } : {}),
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
    return draft.need || draft.service
      ? draft
      : null;
  } catch {
    return null;
  }
}

export function prepareAgentOpportunityPreview(
  draft: AgentOpportunityDraft | null,
  options: AgentOpportunityPreviewOptions,
): AgentOpportunityPreview | null {
  if (!draft) return null;
  const companyName = draft.companyName.trim() || options.client?.title.trim() || '';
  const need = draft.need?.trim() || '';
  const service = draft.service?.trim() || '';
  if (!companyName || (!need && !service)) return null;

  const status = draft.status ?? 'new';
  const guidance = getStageGuidance(status);
  const clientSource = options.client?.source?.trim();
  const source = draft.source?.trim() || clientSource ||
    (options.language === 'es' ? `Chat con agente · ${options.agentTitle}` : `Chat agente · ${options.agentTitle}`);
  const defaultAction = guidance.nextAction[options.language === 'es' ? 1 : 0];

  return {
    companyName,
    contact: draft.contact?.trim() || options.client?.contact?.trim() || '',
    need,
    service,
    source,
    status,
    ...(draft.estimatedValue !== undefined ? { estimatedValue: draft.estimatedValue } : {}),
    probability: draft.probability ?? guidance.probability,
    nextAction: draft.nextAction?.trim() || defaultAction,
    nextActionDate: draft.nextActionDate || dateAfterLocalDays(guidance.daysUntil, options.now),
    defaults: {
      source: !draft.source?.trim() && !clientSource,
      status: draft.status === undefined,
      probability: draft.probability === undefined,
      nextAction: !draft.nextAction?.trim(),
      nextActionDate: !draft.nextActionDate,
    },
  };
}

export function visibleAgentMessage(content: string): string {
  return content.replace(stripMarkerPattern, '').trim();
}
