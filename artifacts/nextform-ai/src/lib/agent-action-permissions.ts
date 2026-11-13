const LEGACY_AGENT_ACTIONS = [
  'crm.opportunity.create',
  'crm.opportunity.update',
  'crm.activity.create',
];

/**
 * Keep the historical defaults for agents with no stored allowlist. Once an
 * allowlist exists, including [], it is the source of truth.
 */
export function resolveAgentChatActions(configured: string[] | null | undefined): string[] {
  return [...new Set(configured == null ? LEGACY_AGENT_ACTIONS : configured)];
}
