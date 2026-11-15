import assert from 'node:assert/strict';
import { proposalRecoveryStore, setProposalRecoveryOwner, PROPOSAL_OWNER_KEY, type RecoveredProposal } from '../src/lib/proposal-recovery';

class MemoryStorage {
  getItem(k: string) { return Object.hasOwn(this, k) ? String((this as any)[k]) : null; }
  setItem(k: string, v: string) { (this as any)[k] = v; }
  removeItem(k: string) { delete (this as any)[k]; }
}
const storage = new MemoryStorage();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
const scope = { owner: 'synthetic-a@example.test', agentId: 'a', messageId: 'm', leadId: 'l' };
const draft: RecoveredProposal = { ...scope, id: 'tab-a', base: 'server', content: 'local', updatedAt: 1 };
setProposalRecoveryOwner(scope.owner);
const store = proposalRecoveryStore(scope);
store.put(draft);
assert.deepEqual(store.list(), [draft], 'same user/agent/message/lead can recover');
assert.deepEqual(proposalRecoveryStore({ ...scope, messageId: 'another' }).list(), []);
assert.deepEqual(proposalRecoveryStore({ ...scope, agentId: 'another' }).list(), []);
assert.deepEqual(proposalRecoveryStore({ ...scope, leadId: 'another' }).list(), []);
const newer = { ...draft, content: 'newer', updatedAt: 2 };
store.put(newer);
store.remove(draft);
assert.deepEqual(store.list(), [newer], 'late acknowledgment cannot delete a newer snapshot');
store.put({ ...draft, id: 'tab-b' });
assert.equal(store.list().length, 2, 'concurrent editors preserve independent snapshots');
store.remove(newer);
assert.equal(store.list().length, 1);
assert.throws(() => proposalRecoveryStore({ ...scope, owner: 'b@example.test' }).list(), /OWNER_CHANGED/);
setProposalRecoveryOwner('b@example.test');
assert.throws(() => store.put(draft), /OWNER_CHANGED/);
assert.equal(Object.keys(storage).filter(k => k.startsWith('nextform:proposal-recovery:')).length, 0);
setProposalRecoveryOwner(null);
assert.equal(storage.getItem(PROPOSAL_OWNER_KEY), null);
console.log('PASS proposal journal: scope isolation, separate editors, stale acknowledgment, logout/account clearing.');
