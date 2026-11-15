// Only unsynchronized drafts live here. Never persist credentials or auth state.
const PREFIX = 'nextform:proposal-recovery:v1:';
export const PROPOSAL_OWNER_KEY = 'nextform:proposal-owner:v1';
export type ProposalScope = { owner: string; agentId: string; messageId: string; leadId: string };
export type RecoveredProposal = ProposalScope & {
  id: string; base: string; content: string; updatedAt: number;
};
const scopeKey = (scope: ProposalScope) =>
  `${PREFIX}${[scope.owner, scope.agentId, scope.messageId, scope.leadId].map(encodeURIComponent).join(':')}:`;
const key = (draft: RecoveredProposal) => `${scopeKey(draft)}${draft.id}`;

export function setProposalRecoveryOwner(owner: string | null) {
  try {
    if (localStorage.getItem(PROPOSAL_OWNER_KEY) === owner) return;
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
    if (owner) localStorage.setItem(PROPOSAL_OWNER_KEY, owner);
    else localStorage.removeItem(PROPOSAL_OWNER_KEY);
  } catch { /* The editor reports unavailable recovery storage; auth remains usable. */ }
}
export function proposalRecoveryStore(scope: ProposalScope) {
  const assertOwner = () => {
    if (localStorage.getItem(PROPOSAL_OWNER_KEY) !== scope.owner) throw new Error('PROPOSAL_OWNER_CHANGED');
  };
  return {
    list(): RecoveredProposal[] {
      assertOwner();
      return Object.keys(localStorage).filter(k => k.startsWith(scopeKey(scope))).flatMap(k => {
        try {
          const d = JSON.parse(localStorage.getItem(k) ?? 'null') as RecoveredProposal;
          return d && d.owner === scope.owner && d.agentId === scope.agentId &&
            d.messageId === scope.messageId && d.leadId === scope.leadId &&
            typeof d.id === 'string' && typeof d.content === 'string' && d.content.length <= 60000 &&
            typeof d.base === 'string' && d.base.length <= 60000 &&
            Number.isFinite(d.updatedAt) ? [d] : [];
        } catch { return []; }
      }).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    put(draft: RecoveredProposal) {
      assertOwner();
      const serialized = JSON.stringify(draft);
      localStorage.setItem(key(draft), serialized);
      if (localStorage.getItem(key(draft)) !== serialized) throw new Error('PROPOSAL_STORAGE_UNAVAILABLE');
    },
    remove(draft: RecoveredProposal) {
      assertOwner();
      // Never erase a newer draft written by a different editor/tab.
      const current = localStorage.getItem(key(draft));
      if (current === JSON.stringify(draft)) localStorage.removeItem(key(draft));
    },
  };
}
