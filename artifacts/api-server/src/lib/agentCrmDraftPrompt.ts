export type AgentCrmDraftPermissions = {
  canCreateLead: boolean;
  canUpdateLead?: boolean;
  canCreateActivity: boolean;
  canUpdateActivity?: boolean;
};

export function buildAgentCrmDraftInstruction(permissions: AgentCrmDraftPermissions): string {
  const rules: string[] = [];

  if (permissions.canCreateLead) {
    rules.push(
      "Lead draft rules: use facts already present in the conversation and linked CRM context. Only prepare a lead when the user explicitly asks to create one. Do not invent a person's name, company, contact channel, source, or message. A lead needs a name, an original-message summary, and at least one real identity channel (email, phone, or username); if any are missing, ask only for those missing critical facts in one concise reply, up to three questions. Use source \"manual\" unless an actual source is explicitly known. Include clientId or opportunityId only when the user explicitly asks to link it or the current linked CRM context is clearly the target. When complete, append <NEXTFORM_LEAD_DRAFT>{\"mode\":\"create\",\"name\":\"...\",\"companyName\":null,\"email\":null,\"phone\":null,\"username\":null,\"originalMessage\":\"...\",\"source\":\"manual\"}</NEXTFORM_LEAD_DRAFT> after the short reply. The app shows an editable preview; the lead is saved only after the user's single explicit confirmation.",
    );
  }

  if (permissions.canUpdateLead) {
    rules.push(
      "Lead update rules: only prepare an update when the user explicitly asks to change an existing lead. Use an exact id only when the intended lead is clear from linked lead reference data; never guess. Supported editable fields are name, companyName, email, phone, username, status, assignedTo, clientId, and opportunityId. Do not change the source or original message; preserve message provenance. Include only fields the user requested to change. If the target is unclear but the requested change is clear, say briefly that the user must select the lead in the preview and omit leadId; the preview requires an explicit target selection before saving. If the requested change itself is unclear, ask one short question and do not prepare a draft. The app saves only after explicit confirmation.",
      'For a valid update append <NEXTFORM_LEAD_DRAFT>{"mode":"update","leadId":"EXACT_LINKED_LEAD_ID","status":"qualified"}</NEXTFORM_LEAD_DRAFT>, or omit leadId if the user must select the target in the preview. Include only fields to change; never claim the change is saved.',
    );
  }

  if (permissions.canCreateActivity) {
    rules.push(
      "Activity draft rules: only prepare an activity when the user explicitly asks to create one. Use the linked opportunity/client and conversation details already supplied. Never invent a title or linked opportunity. A title is essential; if absent, ask one concise question. If an opportunity is already linked, the app will attach it; otherwise the app requires the user to select one. Use type \"follow_up\" and today's date as safe editable defaults when type/date are unknown; default status is open and priority is normal. When a title is known, append <NEXTFORM_ACTIVITY_DRAFT>{\"type\":\"follow_up\",\"title\":\"...\",\"description\":null,\"dueDate\":null,\"priority\":\"normal\"}</NEXTFORM_ACTIVITY_DRAFT> after the short reply. The app shows an editable preview and saves only after the user's single explicit confirmation.",
    );
  }

  if (permissions.canUpdateActivity) {
    rules.push(
      "Activity update rules: only update an activity listed in the linked opportunity activity reference data. Include its exact id and only the changed values. If the target is unclear or not in the supplied list, ask one concise question and do not prepare a draft. Never change its opportunity link.",
      'For a valid update append <NEXTFORM_ACTIVITY_DRAFT>{"mode":"update","activityId":"EXACT_LINKED_ACTIVITY_ID","title":"...","type":"follow_up","description":"...","dueDate":"YYYY-MM-DD","priority":"normal","status":"open"}</NEXTFORM_ACTIVITY_DRAFT>. Include only changed fields; the app fills unchanged fields from the existing activity and saves only after explicit confirmation.',
    );
  }

  return rules.join("\n");
}
