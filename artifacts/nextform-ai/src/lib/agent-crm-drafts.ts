import type { ActivityInput, LeadInboxReceive } from '@workspace/api-client-react';

export type AgentLeadDraft = {
  name: string;
  companyName?: string;
  email?: string;
  phone?: string;
  username?: string;
  originalMessage?: string;
  source?: LeadInboxReceive['source'];
};

export type AgentActivityDraft = Pick<ActivityInput, 'type' | 'title' | 'description' | 'dueDate' | 'priority'>;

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
  return {
    name: text(data.name, 200) ?? '',
    companyName: text(data.companyName, 200),
    email: text(data.email, 254),
    phone: text(data.phone, 80),
    username: text(data.username, 200),
    originalMessage: text(data.originalMessage, 12000),
    source,
  };
}

export function missingAgentLeadFields(draft: AgentLeadDraft): Array<'name' | 'identity' | 'message'> {
  const missing: Array<'name' | 'identity' | 'message'> = [];
  if (!draft.name.trim()) missing.push('name');
  if (!(draft.email?.trim() || draft.phone?.trim() || draft.username?.trim())) missing.push('identity');
  if (!draft.originalMessage?.trim()) missing.push('message');
  return missing;
}

export function parseAgentActivityDraft(content: string): AgentActivityDraft | null {
  const data = markerData(content, activityPattern);
  if (!data) return null;
  const title = text(data.title, 200);
  if (!title) return null;
  const types: ActivityInput['type'][] = ['call', 'email', 'meeting', 'message', 'note', 'follow_up'];
  const priorities: NonNullable<ActivityInput['priority']>[] = ['low', 'normal', 'high'];
  return {
    type: types.includes(data.type as ActivityInput['type']) ? data.type as ActivityInput['type'] : 'follow_up',
    title,
    description: text(data.description, 10000) ?? '',
    dueDate: calendarDate(data.dueDate) ?? '',
    priority: priorities.includes(data.priority as NonNullable<ActivityInput['priority']>) ? data.priority as NonNullable<ActivityInput['priority']> : 'normal',
  };
}

export function resolveAgentActivityOpportunityId(linkedOpportunityId?: string | null, selectedOpportunityId?: string | null): string {
  return linkedOpportunityId?.trim() || selectedOpportunityId?.trim() || '';
}

export function visibleAgentMessage(content: string): string {
  return content.replace(metadataPattern, '').trim();
}
