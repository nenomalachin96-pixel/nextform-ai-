import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { and, eq, inArray } from 'drizzle-orm';
import { authSessions, authUsers, db, pool, promptTestRuns, workRecords, workSettings } from '@workspace/db';
import type { Server } from 'node:http';
import './prompt-workbench.test';

async function main() {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  if (process.env.NODE_ENV !== 'test' || process.env.NEXTFORM_ISOLATED_DATABASE !== '1' || !['localhost', '127.0.0.1'].includes(host)) throw new Error('Disposable loopback database required');
  if (process.env.OPENAI_API_KEY?.trim()) throw new Error('No real provider key is allowed in this test');
  process.env.NODE_ENV = 'development'; process.env.AI_PROVIDER = 'mock';
  process.env.SESSION_SECRET = 'synthetic-prompt-test-session-secret-at-least-32-bytes';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url);
    assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'all external requests are blocked');
    return originalFetch(input, init);
  }) as typeof fetch;
  const [{ default: app }, secrets, workspace] = await Promise.all([import('../src/app'), import('../src/lib/internalAuth'), import('../src/lib/workspace')]);
  const uid = `prompt-test-${randomUUID()}`, other = `prompt-test-${randomUUID()}`;
  let server: Server | undefined;
  try {
    // Exercise the reviewed SQL in a transaction-local schema, never against the app schema.
    const migrationClient = await pool.connect();
    try {
      const schema = `prompt_test_migration_${randomUUID().replaceAll('-', '')}`;
      const migration = (await readFile(new URL('../../../lib/db/sql/prompt-test-history.sql', import.meta.url), 'utf8'))
        .replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');
      await migrationClient.query('BEGIN');
      await migrationClient.query(`CREATE SCHEMA "${schema}"`);
      await migrationClient.query(`SET LOCAL search_path TO "${schema}"`);
      await migrationClient.query('CREATE TABLE nextform_records(user_id text NOT NULL, id text NOT NULL, PRIMARY KEY(user_id,id))');
      await migrationClient.query(migration);
      await migrationClient.query("INSERT INTO nextform_records VALUES('synthetic-owner','synthetic-prompt')");
      await migrationClient.query(`INSERT INTO nextform_prompt_test_runs
        (user_id,id,prompt_id,record_version,request_hash,prompt_title,prompt_content,message,history,requested_model,provider_mode,max_tokens,status)
        VALUES('synthetic-owner','synthetic-run','synthetic-prompt','synthetic-version','synthetic-hash','Synthetic','Synthetic','Synthetic','[]','synthetic','development_mock',16,'pending')`);
      assert.equal((await migrationClient.query('SELECT count(*)::int AS count FROM nextform_prompt_test_runs')).rows[0].count, 1);
      await migrationClient.query("DELETE FROM nextform_records WHERE user_id='synthetic-owner'");
      assert.equal((await migrationClient.query('SELECT count(*)::int AS count FROM nextform_prompt_test_runs')).rows[0].count, 0);
      console.log('PASS: reviewed additive SQL migration and composite deletion cascade in a rolled-back isolated schema');
    } finally {
      await migrationClient.query('ROLLBACK');
      migrationClient.release();
    }
    await db.insert(authUsers).values([uid, other].map(id => ({ id, email: `${id}@example.test`, passwordHash: 'synthetic-unused' })));
    const cookies: string[] = [];
    for (const userId of [uid, other]) {
      const token = secrets.createOpaqueToken();
      await db.insert(authSessions).values({ id: randomUUID(), userId, tokenHash: secrets.hashSessionToken(token), expiresAt: new Date(Date.now() + 600000), createdAt: new Date(), lastSeenAt: new Date() });
      cookies.push(`nextform_session=${token}`);
    }
    const saved = await workspace.saveRecord(uid, { kind: 'prompt', title: 'Synthetic prompt history', content: 'Immutable synthetic instructions' });
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => { server!.once('listening', resolve); server!.once('error', reject); });
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    const origin = `http://127.0.0.1:${address.port}`, path = `/api/prompts/${saved.id}/tests`;
    const request = (suffix: string, cookie = cookies[0], body?: unknown) => fetch(`${origin}${path}${suffix}`, {
      method: body === undefined ? 'GET' : 'POST', headers: { cookie, origin, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const body = { requestId: randomUUID(), recordVersion: saved.updatedAt, message: 'Synthetic case', history: [] };
    const casePath = `/api/prompts/${saved.id}/cases`;
    const casesRequest = (input?: unknown, cookie = cookies[0], target = casePath) => fetch(`${origin}${target}`, {
      method: input === undefined ? 'GET' : 'PUT', headers: { cookie, origin, 'Content-Type': 'application/json' },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    const caseItem = { id: randomUUID(), name: 'Synthetic case', message: body.message, expectation: 'Manual review', required: ['MOCK'], forbidden: ['password'] };
    const caseInput = { recordVersion: saved.updatedAt, expectedVersion: null, cases: [caseItem] };
    assert.equal((await casesRequest(undefined, cookies[1])).status, 404);
    assert.equal((await casesRequest(caseInput, cookies[1])).status, 404);
    assert.deepEqual((await (await casesRequest()).json()).cases, []);
    for (const invalid of [
      { ...caseInput, cases: [{ ...caseItem, message: '' }] },
      { ...caseInput, cases: [caseItem, { ...caseItem, id: randomUUID(), name: 'SYNTHETIC CASE' }] },
      { ...caseInput, cases: [{ ...caseItem, forbidden: Array(11).fill('x') }] },
      { ...caseInput, cases: [{ ...caseItem, unknown: true }] },
      { ...caseInput, cases: Array.from({ length: 7 }, (_, n) => ({ ...caseItem, id: randomUUID(), name: String(n), message: 'x'.repeat(7999) })) },
    ]) assert.equal((await casesRequest(invalid)).status, 400);
    assert.equal((await casesRequest({ ...caseInput, recordVersion: '2020-01-01T00:00:00.000Z' })).status, 409);
    const agentRecord = await workspace.saveRecord(uid, { kind: 'agent', title: 'Synthetic wrong kind', content: 'Synthetic', allowedActions: [] });
    assert.equal((await casesRequest(undefined, cookies[0], `/api/prompts/${agentRecord.id}/cases`)).status, 400);
    const concurrentPlans = await Promise.all([casesRequest(caseInput), casesRequest(caseInput)]);
    assert.deepEqual(concurrentPlans.map(r => r.status).sort(), [200, 409], 'concurrent edits cannot overwrite one another');
    const casePlan = await (await casesRequest()).json();
    assert.deepEqual(casePlan.cases, [caseItem]);
    assert.equal(casePlan.recordVersion, saved.updatedAt, 'criteria edits leave prompt instructions and revision unchanged');
    assert.equal('promptTestPlan' in (await workspace.records(uid)).find(r => r.id === saved.id)!, false, 'generic lists do not return internal case plans');
    const backupResponse = await fetch(`${origin}/api/backup`, { headers: { cookie: cookies[0] } });
    assert.equal(backupResponse.status, 200);
    const partialBackup = await backupResponse.json();
    assert.equal(partialBackup.records.find((r: { id: string }) => r.id === saved.id).promptTestPlan, undefined);
    const restored = await fetch(`${origin}/api/backup`, { method: 'POST', headers: { cookie: cookies[0], origin, 'Content-Type': 'application/json' }, body: JSON.stringify(partialBackup) });
    assert.equal(restored.status, 200);
    assert.deepEqual(await (await casesRequest()).json(), casePlan, 'partial JSON merge preserves the existing private plan');
    assert.equal((await request('', cookies[1], body)).status, 404);
    assert.equal((await request('', cookies[1])).status, 404);
    assert.equal((await request('', cookies[0], { ...body, recordVersion: '2020-01-01T00:00:00.000Z' })).status, 409);
    assert.equal((await db.select().from(promptTestRuns).where(eq(promptTestRuns.userId, uid))).length, 0);
    const attempts = await Promise.all(Array.from({ length: 12 }, () => request('', cookies[0], body)));
    assert.ok(attempts.every(response => [200, 409].includes(response.status)));
    const result = await (await request('', cookies[0], body)).json();
    assert.equal(result.historySaved, true); assert.equal(result.replayed, true); assert.equal(result.providerMode, 'development_mock');
    assert.match(result.content, /MOCK/);
    assert.equal((await db.select().from(promptTestRuns).where(eq(promptTestRuns.userId, uid))).length, 1, 'duplicate IDs create one durable run');
    assert.equal((await request('', cookies[0], { ...body, message: 'Different payload' })).status, 409);
    const changed = await workspace.saveRecord(uid, { kind: 'prompt', title: saved.title, content: 'New instructions' }, saved.id);
    assert.deepEqual((await (await casesRequest()).json()).cases, [caseItem], 'normal prompt saves preserve cases');
    assert.equal((await casesRequest({ ...caseInput, expectedVersion: casePlan.version })).status, 409, 'old instruction revision cannot save criteria');
    assert.notEqual(changed.updatedAt, saved.updatedAt);
    const old = await (await request(`/${body.requestId}`)).json();
    assert.equal(old.promptContent, saved.content); assert.equal(old.recordVersion, saved.updatedAt);
    assert.equal(old.userId, undefined); assert.equal(old.requestHash, undefined);
    assert.equal((await request(`/${body.requestId}`, cookies[1])).status, 404);
    assert.equal((await request('', cookies[0], body)).status, 200, 'replay returns the original result even after a newer revision');
    delete process.env.AI_PROVIDER;
    const failedBody = { ...body, requestId: randomUUID(), recordVersion: changed.updatedAt };
    assert.equal((await request('', cookies[0], failedBody)).status, 503);
    process.env.AI_PROVIDER = 'mock';
    assert.equal((await request('', cookies[0], failedBody)).status, 409, 'a failed attempt is never silently retried');
    const failed = await (await request(`/${failedBody.requestId}`)).json();
    assert.equal(failed.status, 'error'); assert.equal(failed.errorCode, 'PROMPT_TEST_FAILED');
    const rows = await db.select().from(promptTestRuns).where(eq(promptTestRuns.userId, uid));
    await db.insert(promptTestRuns).values(Array.from({ length: 21 }, () => ({ ...rows[0], id: randomUUID(), status: 'pending' as const, content: null, inputTokens: null, outputTokens: null, completedAt: null })));
    const firstPage = await (await request('')).json();
    assert.equal(firstPage.items.length, 20); assert.equal(firstPage.nextOffset, 20);
    assert.equal(firstPage.items[0].promptContent, undefined, 'list does not fetch private full snapshots');
    assert.equal((await (await request('?offset=20')).json()).items.length, 3);
    assert.equal((await request('?offset=-1')).status, 400);
    const unavailableTable = `prompt_tests_unavailable_${randomUUID().replaceAll('-', '')}`;
    await pool.query(`ALTER TABLE nextform_prompt_test_runs RENAME TO "${unavailableTable}"`);
    try {
      const unavailable = await request('');
      assert.equal(unavailable.status, 503);
      assert.equal((await unavailable.json()).error, 'PROMPT_TEST_HISTORY_UNAVAILABLE');
      const noStorage = await request('', cookies[0], { ...failedBody, requestId: randomUUID() });
      assert.equal(noStorage.status, 503, 'missing storage stops before a model request');
      assert.equal((await noStorage.json()).error, 'PROMPT_TEST_HISTORY_UNAVAILABLE');
    } finally {
      await pool.query(`ALTER TABLE "${unavailableTable}" RENAME TO nextform_prompt_test_runs`);
    }
    await db.delete(workRecords).where(and(eq(workRecords.userId, uid), eq(workRecords.id, saved.id)));
    assert.equal((await db.select().from(promptTestRuns).where(eq(promptTestRuns.userId, uid))).length, 0, 'record deletion cascades to private test snapshots');
    console.log('PASS: real isolated DB/API prompt tests, synthetic completion, ownership, revisions, durable replay/concurrency, failed claim, pagination and deletion cascade; external requests blocked');
  } finally {
    globalThis.fetch = originalFetch;
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await db.delete(workRecords).where(inArray(workRecords.userId, [uid, other]));
    await db.delete(workSettings).where(inArray(workSettings.userId, [uid, other]));
    await db.delete(authSessions).where(inArray(authSessions.userId, [uid, other]));
    await db.delete(authUsers).where(inArray(authUsers.id, [uid, other]));
    await pool.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
