export const AGENT_ACTIONS = [
  { id: "crm.opportunity.create", category: "crm", available: true, requiresConfirmation: true, permission: "crm:opportunity:create" },
  { id: "crm.opportunity.update", category: "crm", available: true, requiresConfirmation: true, permission: "crm:opportunity:update" },
  { id: "crm.lead.create", category: "crm", available: true, requiresConfirmation: true, permission: "crm:lead:create" },
  { id: "crm.lead.update", category: "crm", available: true, requiresConfirmation: true, permission: "crm:lead:update" },
  { id: "crm.activity.create", category: "crm", available: true, requiresConfirmation: true, permission: "crm:activity:create" },
  { id: "crm.activity.update", category: "crm", available: true, requiresConfirmation: true, permission: "crm:activity:update" },
  { id: "email.draft.create", category: "email", available: false, requiresConfirmation: true, permission: "email:draft:create" },
  { id: "calendar.event.create", category: "calendar", available: false, requiresConfirmation: true, permission: "calendar:event:create" },
  { id: "email.send", category: "email", available: false, requiresConfirmation: true, permission: "email:send" },
  { id: "whatsapp.message.send", category: "whatsapp", available: false, requiresConfirmation: true, permission: "whatsapp:message:send" },
  { id: "documents.upload", category: "documents", available: false, requiresConfirmation: true, permission: "documents:upload" },
  { id: "documents.delete", category: "documents", available: false, requiresConfirmation: true, permission: "documents:delete" },
] as const;

const actionIds = new Set<string>(AGENT_ACTIONS.map((action) => action.id));

export function validateAllowedActions(value: unknown): string[] {
  if (value === undefined) return ["crm.opportunity.create", "crm.opportunity.update"];
  if (!Array.isArray(value) || value.length > AGENT_ACTIONS.length ||
    value.some((id) => typeof id !== "string" || !actionIds.has(id))) {
    throw Object.assign(new Error("AGENT_ACTION_PERMISSION_INVALID"), {
      status: 400,
      code: "AGENT_ACTION_PERMISSION_INVALID",
    });
  }
  const unique = [...new Set(value as string[])];
  if (unique.some((id) => !AGENT_ACTIONS.find((action) => action.id === id)?.available)) {
    throw Object.assign(new Error("AGENT_ACTION_UNAVAILABLE"), {
      status: 400,
      code: "AGENT_ACTION_UNAVAILABLE",
    });
  }
  return unique;
}

/**
 * Activity proposals are a baseline conversational CRM capability. The server
 * still persists an activity only through the authenticated, explicit-save
 * endpoint after the user confirms the preview.
 */
export function agentChatAllowedActions(value: unknown): string[] {
  const configured = validateAllowedActions(value ?? undefined);
  return configured.includes("crm.activity.create")
    ? configured
    : [...configured, "crm.activity.create"];
}
