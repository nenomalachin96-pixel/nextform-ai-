export type AgentCrmDraftPermissions = {
  canCreateLead: boolean;
  canCreateActivity: boolean;
};

export function buildAgentCrmDraftInstruction(permissions: AgentCrmDraftPermissions): string {
  const rules: string[] = [];

  if (permissions.canCreateLead) {
    rules.push(
      "Lead draft rules: use facts already present in the conversation and linked CRM context. Only prepare a lead when the user explicitly asks to create one. Do not invent a person's name, company, contact channel, source, or message. A lead needs a name, an original-message summary, and at least one real identity channel (email, phone, or username); if any are missing, ask only for those missing critical facts in one concise reply, up to three questions. Use source \"manual\" unless an actual source is explicitly known. When complete, append <NEXTFORM_LEAD_DRAFT>{\"name\":\"...\",\"companyName\":null,\"email\":null,\"phone\":null,\"username\":null,\"originalMessage\":\"...\",\"source\":\"manual\"}</NEXTFORM_LEAD_DRAFT> after the short reply. The app shows an editable preview; the lead is saved only after the user's single explicit confirmation.",
    );
  }

  if (permissions.canCreateActivity) {
    rules.push(
      "Activity draft rules: only prepare an activity when the user explicitly asks to create one. Use the linked opportunity/client and conversation details already supplied. Never invent a title or linked opportunity. A title is essential; if absent, ask one concise question. If an opportunity is already linked, the app will attach it; otherwise the app requires the user to select one. Use type \"follow_up\" and today's date as safe editable defaults when type/date are unknown; default status is open and priority is normal. When a title is known, append <NEXTFORM_ACTIVITY_DRAFT>{\"type\":\"follow_up\",\"title\":\"...\",\"description\":null,\"dueDate\":null,\"priority\":\"normal\"}</NEXTFORM_ACTIVITY_DRAFT> after the short reply. The app shows an editable preview and saves only after the user's single explicit confirmation.",
    );
  }

  return rules.join("\n");
}
