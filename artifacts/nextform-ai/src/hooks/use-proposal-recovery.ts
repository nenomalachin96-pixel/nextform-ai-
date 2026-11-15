import { useEffect, useRef, useState } from 'react';
import { useUpdateAgentChatProposal } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { getGetAgentChatQueryKey } from '@workspace/api-client-react';
import { useInternalAuth } from '@/lib/internal-auth';
import { proposalRecoveryStore, PROPOSAL_OWNER_KEY, type RecoveredProposal } from '@/lib/proposal-recovery';

export function useProposalRecovery(input: {
  agentId?: string; messageId?: string; leadId: string; serverContent?: string;
  apply: (content: string) => void;
}) {
  const auth = useInternalAuth();
  const owner = auth.authenticated ? auth.user?.email ?? '' : '';
  const identity = JSON.stringify([owner, input.agentId, input.messageId, input.leadId]);
  const mutation = useUpdateAgentChatProposal();
  const qc = useQueryClient();
  const [status, setStatus] = useState<'saved' | 'local' | 'saving' | 'error' | 'conflict'>('saved');
  const [storageError, setStorageError] = useState(false);
  const [alternatives, setAlternatives] = useState<RecoveredProposal[]>([]);
  const ref = useRef({
    identity: '', base: '', content: '', server: '', id: '', dirty: false,
    conflict: false, active: false, running: false, timer: undefined as ReturnType<typeof setTimeout> | undefined,
    lineage: [] as RecoveredProposal[],
  });
  const apply = useRef(input.apply);
  apply.current = input.apply;
  const scope = { owner, agentId: input.agentId ?? '', messageId: input.messageId ?? '', leadId: input.leadId };
  const store = () => proposalRecoveryStore(scope);
  const enabled = !!(owner && input.agentId && input.messageId && input.serverContent);
  const reloadAlternatives = () => {
    let stored: RecoveredProposal[] = [];
    try { stored = store().list(); } catch { setStorageError(true); }
    const combined = new Map([...stored, ...ref.current.lineage].map(d => [d.id, d]));
    setAlternatives([...combined.values()].filter(d => d.id !== ref.current.id && d.content !== ref.current.content));
  };
  const journal = () => {
    const r = ref.current;
    const draft: RecoveredProposal = { ...scope, id: r.id, base: r.base, content: r.content, updatedAt: Date.now() };
    // Also keep the unsaved snapshot in memory if the browser storage is full.
    r.lineage = [...r.lineage.filter(d => d.id !== draft.id), draft];
    try {
      store().put(draft);
      setStorageError(false);
    } catch { setStorageError(true); }
  };
  useEffect(() => {
    const r = ref.current;
    r.identity = identity;
    r.active = enabled;
    r.base = input.serverContent ?? '';
    r.server = r.base;
    r.content = r.base;
    r.id = crypto.randomUUID();
    r.dirty = false;
    r.conflict = false;
    r.lineage = [];
    r.running = false;
    setStorageError(false);
    setStatus('saved');
    if (enabled) {
      apply.current(r.server);
      try {
        const drafts = store().list();
        // A lost successful response is already reconciled by the server version.
        for (const d of drafts) if (d.content === r.server) store().remove(d);
        const recovered = drafts.find(d => d.content !== r.server);
        if (recovered) {
          r.base = recovered.base;
          r.content = recovered.content;
          r.dirty = true;
          r.lineage = [recovered];
          r.conflict = r.base !== r.server;
          apply.current(r.content);
          setStatus(r.conflict ? 'conflict' : 'local');
          // Recovery never silently writes: the user explicitly retries/reviews.
        }
        reloadAlternatives();
      } catch { setStorageError(true); }
    }
    return () => { r.active = false; if (r.timer) clearTimeout(r.timer); };
    // Scope changes, not query invalidation, initialize a different editor.
  }, [identity, enabled]);

  useEffect(() => {
    const r = ref.current;
    if (!enabled || !r.active || input.serverContent === undefined || input.serverContent === r.server) return;
    r.server = input.serverContent;
    if (!r.dirty && !r.running) {
      r.base = r.server; r.content = r.server;
      apply.current(r.content); setStatus('saved');
    } else if (!r.running && r.base !== r.server && r.content !== r.server) {
      r.conflict = true; setStatus('conflict');
    }
  }, [input.serverContent, enabled]);

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === PROPOSAL_OWNER_KEY && event.newValue !== owner) {
        ref.current.active = false;
        if (ref.current.timer) clearTimeout(ref.current.timer);
        return;
      }
      if (enabled && ref.current.active) reloadAlternatives();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [identity, enabled]);

  const persist = async (): Promise<boolean> => {
    const r = ref.current;
    if (r.timer) clearTimeout(r.timer);
    if (!enabled) return true; // Non-chat proposals retain their existing CRM confirmation flow.
    if (!r.active || r.identity !== identity || r.conflict) return false;
    if (r.running) return false;
    r.running = true;
    const originalIdentity = identity;
    try {
      while (r.dirty && r.active && r.identity === originalIdentity) {
        const content = r.content;
        const expectedContent = r.base;
        const lineage = [...r.lineage];
        setStatus('saving');
        try {
          const saved = await mutation.mutateAsync({
            agentId: scope.agentId, messageId: scope.messageId,
            data: { leadId: scope.leadId, content, expectedContent },
          });
          if (!r.active || r.identity !== originalIdentity) return false;
          r.base = saved.content;
          r.server = saved.content;
          // Late success acknowledges only its snapshot, never newer typed text.
          r.dirty = r.content !== saved.content;
          try {
            for (const d of lineage) store().remove(d);
            r.lineage = r.lineage.filter(d => !lineage.includes(d));
          } catch { setStorageError(true); }
          if (r.dirty) journal();
          else {
            // Typing may have returned to this snapshot while the request was
            // in flight. Its newer journal entry is also acknowledged now.
            try { for (const d of r.lineage) store().remove(d); r.lineage = []; }
            catch { setStorageError(true); }
            setStatus('saved');
          }
          reloadAlternatives();
          void qc.invalidateQueries({ queryKey: getGetAgentChatQueryKey(scope.agentId) });
        } catch (error) {
          if (!r.active || r.identity !== originalIdentity) return false;
          const e = error as { status?: number; message?: string; data?: { error?: string } };
          r.conflict = e.status === 409 || e.message === 'CHAT_PROPOSAL_CONFLICT' || e.data?.error === 'CHAT_PROPOSAL_CONFLICT';
          setStatus(r.conflict ? 'conflict' : 'error');
          journal();
          return false;
        }
      }
      return !r.dirty;
    } finally {
      if (r.identity === originalIdentity) r.running = false;
    }
  };
  const change = (content: string) => {
    const r = ref.current;
    if (!enabled || !r.active) return;
    r.content = content;
    r.dirty = content !== r.base || r.running;
    if (r.timer) clearTimeout(r.timer);
    if (!r.dirty) {
      try { for (const d of r.lineage) store().remove(d); r.lineage = []; } catch { setStorageError(true); }
      setStatus('saved');
      return;
    }
    journal();
    setStatus(r.conflict ? 'conflict' : r.running ? 'saving' : 'local');
    if (!r.conflict) r.timer = setTimeout(() => { void persist(); }, 350);
  };
  const choose = async (choice: 'server' | 'local') => {
    if (!enabled || ref.current.running) return;
    // Retrieve current history, not a potentially stale query-cache snapshot.
    const response = await fetch(`${import.meta.env.BASE_URL}api/agents/${encodeURIComponent(scope.agentId)}/chat`, {
      credentials: 'same-origin', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('PROPOSAL_RELOAD_FAILED');
    const thread = await response.json() as { messages: { id: string; content: string }[] };
    const server = thread.messages.find(m => m.id === scope.messageId)?.content;
    if (!server) throw new Error('PROPOSAL_RELOAD_FAILED');
    const r = ref.current;
    if (!r.active || r.identity !== identity) return;
    r.server = server;
    if (choice === 'server') {
      // Keep the local draft as an explicit alternative; never silently discard it.
      journal();
      r.id = crypto.randomUUID();
      r.content = server; r.base = server; r.dirty = false; r.conflict = false;
      apply.current(server); setStatus('saved'); reloadAlternatives();
    } else {
      r.base = server; r.conflict = false; r.dirty = r.content !== server;
      journal(); setStatus('local'); await persist();
    }
  };
  const restore = (draft: RecoveredProposal) => {
    if (ref.current.running) return;
    const r = ref.current;
    r.content = draft.content; r.base = draft.base; r.lineage.push(draft);
    r.dirty = true; r.conflict = r.base !== r.server;
    apply.current(r.content); journal(); setStatus(r.conflict ? 'conflict' : 'local');
    reloadAlternatives();
  };
  return {
    status, storageError, alternatives, persist, change, choose, restore,
    content: () => ref.current.content,
    pending: () => ref.current.dirty || ref.current.running || ref.current.conflict,
  };
}
