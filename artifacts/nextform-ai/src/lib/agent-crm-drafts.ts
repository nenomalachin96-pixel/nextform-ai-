import type {
  ActivityInput,
  LeadInboxItem,
  LeadInboxReceive,
  LeadInboxStatus,
  LeadInboxUpdate,
} from '@workspace/api-client-react';

export type AgentLeadDraft = {
  mode?: 'create' | 'update';
  leadId?: string;
  name: string;
  companyName?: string;
  email?: string;
  phone?: string;
  username?: string;
  originalMessage?: string;
  source?: LeadInboxReceive['source'];
  status?: LeadInboxStatus;
  assignedTo?: string;
  clientId?: string;
  opportunityId?: string;
  changedFields?: Array<
    'name' | 'companyName' | 'email' | 'phone' | 'username' | 'status' | 'assignedTo' | 'clientId' | 'opportunityId'
  >;
};

export type AgentActivityDraft = Pick<ActivityInput, 'type' | 'title' | 'description' | 'dueDate' | 'priority' | 'status'> & {
  mode?: 'create' | 'update';
  activityId?: string;
  opportunityId?: string;
  changedFields?: Array<'type' | 'title' | 'description' | 'dueDate' | 'priority' | 'status'>;
};

const leadPattern = /<NEXTFORM_LEAD_DRAFT>([\s\S]*?)<\/NEXTFORM_LEAD_DRAFT>/i;
const activityPattern = /<NEXTFORM_ACTIVITY_DRAFT>([\s\S]*?)<\/NEXTFORM_ACTIVITY_DRAFT>/i;
const metadataPattern = /<NEXTFORM_(?:OPPORTUNITY|LEAD|ACTIVITY)_DRAFT>[\s\S]*?(?:<\/NEXTFORM_(?:OPPORTUNITY|LEAD|ACTIVITY)_DRAFT>|$)/gi;

function text(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().slice(0, maxLength);
  return normalized || undefined;
}

function calendarDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? undefined : value;
}

function markerData(content: string, pattern: RegExp): Record<string, unknown> | null {
  const match = pattern.exec(content);
  pattern.lastIndex = 0;
  if (!match) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function parseAgentLeadDraft(content: string): AgentLeadDraft | null {
  const data = markerData(content, leadPattern);
  if (!data) return null;
  const source = ['manual', 'email', 'instagram', 'tiktok'].includes(String(data.source))
    ? data.source as LeadInboxReceive['source']
    : undefined;
  const mode = data.mode === 'update' ? 'update' : 'create';
  const leadId = text(data.leadId, 100);
  const statuses: LeadInboxStatus[] = ['new', 'in_review', 'to_verify', 'qualified', 'discarded'];
  const changedFields = ([
    'name', 'companyName', 'email', 'phone', 'username', 'status', 'assignedTo', 'clientId', 'opportunityId',
  ] as const).filter((key) => Object.prototype.hasOwnProperty.call(data, key));
  return {
    mode,
    leadId,
    name: text(data.name, 200) ?? '',
    companyName: text(data.companyName, 200),
    email: text(data.email, 254),
    phone: text(data.phone, 80),
    username: text(data.username, 200),
    originalMessage: text(data.originalMessage, 12000),
    source,
    status: statuses.includes(data.status as LeadInboxStatus) ? data.status as LeadInboxStatus : undefined,
    assignedTo: text(data.assignedTo, 200),
    clientId: text(data.clientId, 100),
    opportunityId: text(data.opportunityId, 100),
    changedFields,
  };
}

export function missingAgentLeadFields(draft: AgentLeadDraft): Array<'name' | 'identity' | 'message'> {
  if (draft.mode === 'update') return [];
  const missing: Array<'name' | 'identity' | 'message'> = [];
  if (!draft.name.trim()) missing.push('name');
  if (!(draft.email?.trim() || draft.phone?.trim() || draft.username?.trim())) missing.push('identity');
  if (!draft.originalMessage?.trim()) missing.push('message');
  return missing;
}

export function buildAgentLeadUpdatePayload(
  draft: AgentLeadDraft,
  lead: LeadInboxItem,
): LeadInboxUpdate {
  const changes: LeadInboxUpdate = {};
  const requested = new Set(draft.changedFields ?? []);
  const compareText = (
    key: 'name' | 'companyName' | 'email' | 'phone' | 'username' | 'assignedTo',
    current: string | null | undefined,
    next: string | null | undefined,
  ) => {
    if (!requested.has(key)) return;
    const normalizedNext = next?.trim() ?? '';
    if (normalizedNext !== (current ?? '')) {
      (changes as Record<string, unknown>)[key] = normalizedNext || (key === 'name' ? '' : null);
    }
  };
  compareText('name', lead.name, draft.name);
  compareText('companyName', lead.companyName, draft.companyName);
  compareText('email', lead.email, draft.email);
  compareText('phone', lead.phone, draft.phone);
  compareText('username', lead.username, draft.username);
  compareText('assignedTo', lead.assignedTo, draft.assignedTo);
  if (requested.has('status') && draft.status && draft.status !== lead.status) changes.status = draft.status;
  if (requested.has('clientId') && (draft.clientId ?? '') !== (lead.clientId ?? '')) changes.clientId = draft.clientId || null;
  if (requested.has('opportunityId') && (draft.opportunityId ?? '') !== (lead.opportunityId ?? '')) changes.opportunityId = draft.opportunityId || null;
  return changes;
}

export function parseAgentActivityDraft(content: string): AgentActivityDraft | null {
  const data = markerData(content, activityPattern);
  if (!data) return null;
  const mode = data.mode === 'update' ? 'update' : 'create';
  const activityId = text(data.activityId, 100);
  if (mode === 'update' && !activityId) return null;
  const title = text(data.title, 200) ?? '';
  if (mode === 'create' && !title) return null;
  const types: ActivityInput['type'][] = ['call', 'email', 'meeting', 'message', 'note', 'follow_up'];
  const priorities: NonNullable<ActivityInput['priority']>[] = ['low', 'normal', 'high'];
  const statuses: NonNullable<ActivityInput['status']>[] = ['open', 'completed'];
  const changedFields = (['type', 'title', 'description', 'dueDate', 'priority', 'status'] as const)
    .filter((key) => Object.prototype.hasOwnProperty.call(data, key));
  return {
    mode,
    activityId,
    opportunityId: mode === 'create' ? text(data.opportunityId, 100) : undefined,
    changedFields,
    type: types.includes(data.type as ActivityInput['type']) ? data.type as ActivityInput['type'] : 'follow_up',
    title,
    description: text(data.description, 10000) ?? '',
    dueDate: calendarDate(data.dueDate) ?? '',
    priority: priorities.includes(data.priority as NonNullable<ActivityInput['priority']>) ? data.priority as NonNullable<ActivityInput['priority']> : 'normal',
    status: statuses.includes(data.status as NonNullable<ActivityInput['status']>)
      ? data.status as NonNullable<ActivityInput['status']>
      : undefined,
  };
}

export function resolveAgentActivityOpportunityId(linkedOpportunityId?: string | null, selectedOpportunityId?: string | null): string {
  return linkedOpportunityId?.trim() || selectedOpportunityId?.trim() || '';
}

export function visibleAgentMessage(content: string): string {
  return content.replace(metadataPattern, '').trim();
}
