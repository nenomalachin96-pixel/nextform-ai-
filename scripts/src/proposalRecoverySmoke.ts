import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";

export async function runProposalRecoverySmoke(
  page: Page, origin: string, databaseUrl: string,
  credentials: { email: string; password: string }, mark: (s: string) => void,
) {
  const url = new URL(databaseUrl);
  assert.equal(url.hostname, "127.0.0.1");
  assert.match(url.pathname, /test/);
  const require = createRequire(new URL("../../lib/db/package.json", import.meta.url));
  const { Client } = require("pg");
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  const headers = { origin, "sec-fetch-site": "same-origin" };
  let writes = 0;
  let crmMutations = 0;
  let generation = 0;
  await page.context().route("**/*", route => {
    if (new URL(route.request().url()).origin !== origin) return route.abort();
    const p = new URL(route.request().url()).pathname;
    if (route.request().method() === "POST" && /\/chat\/messages$/.test(p)) {
      generation++;
      return route.abort();
    }
    if (/^(POST|PUT|PATCH|DELETE)$/.test(route.request().method()) &&
      /^\/api\/(opportunities|activities|lead-inbox|records)(?:\/|$)/.test(p)) crmMutations++;
    if (route.request().method() === "POST" && /\/(opportunity|activities)$/.test(p)) writes++;
    return route.continue();
  });
  const proposal = (title: string) => `Proposta da rivedere.
<NEXTFORM_OPPORTUNITY_DRAFT>${JSON.stringify({
    companyName: title, contact: "Synthetic Contact", need: "Synthetic need",
    service: "", probability: 25, nextAction: "Review", nextActionDate: "2026-12-10", notes: "",
  })}</NEXTFORM_OPPORTUNITY_DRAFT>
<NEXTFORM_ACTIVITY_DRAFT>${JSON.stringify({
    type: "follow_up", title: "Synthetic follow up", dueDate: "2026-12-10",
    priority: "normal", description: "Synthetic notes",
  })}</NEXTFORM_ACTIVITY_DRAFT>`;
  try {
    const agentResponse = await page.request.post(`${origin}/api/records`, { headers, data: {
      kind: "agent", title: `Recovery fixture ${randomUUID()}`, content: "Synthetic instructions",
      agentType: "conversational", aiProvider: "openai", aiModel: "gpt-4o-mini",
      allowedActions: ["crm.opportunity.create", "crm.activity.create"],
    } });
    assert.equal(agentResponse.status(), 201);
    const { id: agentId } = await agentResponse.json();
    const leadResponse = await page.request.post(`${origin}/api/lead-inbox`, { headers, data: {
      source: "manual", name: "Synthetic Contact", companyName: "Original Company",
      originalMessage: "Synthetic fixture only", email: `recovery-${randomUUID()}@example.test`,
    } });
    assert.equal(leadResponse.status(), 201);
    const leadBody = await leadResponse.json();
    const leadId = leadBody.lead?.id ?? leadBody.id;
    assert.ok(leadId);
    const uid = (await db.query("SELECT id FROM nextform_auth_users WHERE email=$1", [credentials.email])).rows[0].id;
    const messageId = randomUUID();
    await db.query("INSERT INTO nextform_agent_chats(user_id,agent_id) VALUES($1,$2)", [uid, agentId]);
    await db.query(`INSERT INTO nextform_agent_chat_messages(user_id,agent_id,id,role,content,lead_id,status)
      VALUES($1,$2,$3,'assistant',$4,$5,'complete')`, [uid, agentId, messageId, proposal("Original Company"), leadId]);
    const chatUrl = `${origin}/agents/${agentId}/chat?leadId=${leadId}`;
    const open = async (p = page) => {
      await p.goto(chatUrl);
      await p.getByTestId(`button-review-lead-qualifier-proposal-${messageId}`).click();
      await p.getByTestId("dialog-lead-approved-next-steps").waitFor();
    };
    const field = () => page.getByTestId("input-approved-opportunity-title");
    const persisted = async () => (await db.query(
      "SELECT content FROM nextform_agent_chat_messages WHERE user_id=$1 AND agent_id=$2 AND id=$3", [uid, agentId, messageId],
    )).rows[0].content as string;
    const draftValue = (content: string, type: "OPPORTUNITY" | "ACTIVITY") => {
      const match = content.match(new RegExp(`<NEXTFORM_${type}_DRAFT>([\\s\\S]*?)<\\/NEXTFORM_${type}_DRAFT>`));
      assert.ok(match?.[1], `${type} proposal exists`);
      return JSON.parse(match[1]) as Record<string, unknown>;
    };
    const dismissedIn = async (type: "OPPORTUNITY" | "ACTIVITY") =>
      draftValue(await persisted(), type).dismissed === true;
    const waitDismissed = async (type: "OPPORTUNITY" | "ACTIVITY", value: boolean) => {
      for (let i = 0; i < 50; i++) {
        if (await dismissedIn(type) === value) return;
        await page.waitForTimeout(100);
      }
      assert.equal(await dismissedIn(type), value, `${type} persisted dismissed state`);
    };
    const localCount = () => page.evaluate(() =>
      Object.keys(localStorage).filter(k => k.startsWith("nextform:proposal-recovery:v1:")).length);
    const patchPath = `**/api/agents/${agentId}/chat/messages/${messageId}/proposal`;
    let failSaves = true;
    let delayNext = false;
    let release: (() => void) | undefined;
    await page.context().route(patchPath, async route => {
      if (route.request().method() !== "PATCH") return route.continue();
      if (failSaves) return route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"FIXTURE_OUTAGE"}' });
      if (delayNext) {
        delayNext = false;
        await new Promise<void>(resolve => { release = resolve; });
      }
      return route.continue();
    });
    mark("proposal recovery: persistent outage and refresh");
    await open();
    await field().fill("Unsynchronized Company");
    await page.getByTestId("text-agent-proposal-save-error").waitFor();
    await page.waitForTimeout(600);
    assert.ok((await persisted()).includes("Original Company"));
    assert.ok(await localCount() > 0);
    await open(); // real reload/navigation with a failing server
    assert.equal(await field().inputValue(), "Unsynchronized Company");
    assert.match(await page.getByTestId("text-proposal-local-draft").innerText(), /Bozza locale/);
    // Close the actual tab, then restore from durable storage in a new tab.
    const context = page.context();
    const replacement = await context.newPage();
    await page.close();
    page = replacement;
    await open();
    assert.equal(await field().inputValue(), "Unsynchronized Company");
    failSaves = false;
    await page.getByTestId("button-retry-agent-proposal-save").click();
    await page.getByTestId("text-agent-proposal-save-error").waitFor({ state: "hidden" });
    assert.ok((await persisted()).includes("Unsynchronized Company"));
    assert.equal(await localCount(), 0);
    await open();
    assert.equal(await field().inputValue(), "Unsynchronized Company");
    assert.equal(await page.getByTestId("text-proposal-local-draft").count(), 0);
    console.log("PASS #105 browser: persistent outage, refresh, closed/reopened tab, recovery and confirmed save without draft resurrection (real isolated API/PG).");
    const current = await persisted();
    const attempts = ["Concurrent A", "Concurrent B"].map(title => ({
      leadId, expectedContent: current, content: current.replace("Unsynchronized Company", title),
    }));
    const concurrent = await Promise.all(attempts.map(data => page.request.patch(
      `${origin}/api/agents/${agentId}/chat/messages/${messageId}/proposal`, { headers, data },
    )));
    assert.deepEqual(concurrent.map(r => r.status()).sort(), [200, 409]);
    const winner = concurrent.findIndex(r => r.status() === 200);
    const reconciled = await page.request.patch(`${origin}/api/agents/${agentId}/chat/messages/${messageId}/proposal`, {
      headers, data: attempts[winner],
    });
    assert.equal(reconciled.status(), 200, "lost successful response reconciles idempotently");
    const restoreBase = await page.request.patch(`${origin}/api/agents/${agentId}/chat/messages/${messageId}/proposal`, {
      headers, data: { leadId, content: current, expectedContent: await persisted() },
    });
    assert.equal(restoreBase.status(), 200);
    console.log("PASS #105 isolated API: simultaneous saves produce 200/409; lost response reconciles without overwriting.");

    mark("proposal recovery: newer server version and explicit conflict");
    failSaves = true;
    await field().fill("Local Conflict Version");
    await page.waitForTimeout(650);
    const base = await persisted();
    const remote = base.replace("Unsynchronized Company", "Newer Server Version");
    const remoteSave = await page.request.patch(`${origin}/api/agents/${agentId}/chat/messages/${messageId}/proposal`, {
      headers, data: { leadId, content: remote, expectedContent: base },
    });
    assert.equal(remoteSave.status(), 200);
    await open();
    await page.getByTestId("text-proposal-conflict").waitFor();
    assert.equal(await field().inputValue(), "Local Conflict Version");
    assert.ok((await persisted()).includes("Newer Server Version"));
    await page.getByTestId("button-proposal-use-server").click();
    await page.waitForFunction(() => (globalThis as any).document.querySelector('[data-testid="input-approved-opportunity-title"]')?.value === "Newer Server Version");
    await page.getByTestId("select-proposal-recovery").selectOption({ index: 1 });
    assert.equal(await field().inputValue(), "Local Conflict Version");
    failSaves = false;
    await page.getByTestId("button-proposal-use-local").click();
    await page.getByTestId("text-proposal-conflict").waitFor({ state: "hidden" });
    await page.getByTestId("text-agent-proposal-save-error").waitFor({ state: "hidden" });
    assert.ok((await persisted()).includes("Local Conflict Version"));
    assert.equal(await localCount(), 0);
    console.log("PASS #105 browser: newer server protected, both versions viewable, explicit resolution required.");

    mark("proposal recovery: delayed save cannot acknowledge newer typing");
    delayNext = true;
    await field().fill("First In Flight");
    for (let i = 0; i < 100 && !release; i++) await page.waitForTimeout(30);
    assert.ok(release);
    await field().fill("Newer While Saving");
    assert.ok(await localCount() > 0);
    release();
    await page.getByTestId("text-agent-proposal-save-error").waitFor({ state: "hidden" });
    assert.equal(await field().inputValue(), "Newer While Saving");
    assert.ok((await persisted()).includes("Newer While Saving"));
    assert.equal(await localCount(), 0);
    console.log("PASS #105 browser: delayed response does not erase/acknowledge unsaved newer edits.");

    mark("proposal status: rejected badge, restore and sibling isolation");
    const statusIds = {
      OPPORTUNITY: {
        pending: "badge-opportunity-proposal-pending",
        rejected: "badge-opportunity-proposal-dismissed",
        reject: "button-reject-opportunity-proposal",
        restore: "button-restore-opportunity-proposal",
        accept: "button-accept-opportunity-proposal",
      },
      ACTIVITY: {
        pending: "badge-follow-up-pending",
        rejected: "badge-follow-up-dismissed",
        reject: "button-reject-activity-proposal",
        restore: "button-restore-activity-proposal",
        accept: "button-accept-activity-proposal",
      },
    } as const;
    const siblingType = (type: "OPPORTUNITY" | "ACTIVITY") =>
      type === "OPPORTUNITY" ? "ACTIVITY" as const : "OPPORTUNITY" as const;
    const runStatusCycle = async (type: "OPPORTUNITY" | "ACTIVITY", lang: "it" | "es", failRestore = false) => {
      const own = statusIds[type];
      const sibling = statusIds[siblingType(type)];
      await open();
      await page.getByTestId(own.pending).waitFor();
      await page.getByTestId(sibling.pending).waitFor();
      assert.equal(await page.getByTestId(own.pending).innerText(), lang === "it" ? "In attesa" : "Pendiente");
      const before = await persisted();
      const siblingBefore = draftValue(before, siblingType(type));
      const proseBefore = before.replace(/<NEXTFORM_(?:OPPORTUNITY|ACTIVITY)_DRAFT>[\s\S]*?<\/NEXTFORM_(?:OPPORTUNITY|ACTIVITY)_DRAFT>/g, "").trim();

      await page.getByTestId(own.reject).click();
      await page.getByTestId(own.rejected).waitFor();
      await page.getByTestId(sibling.pending).waitFor();
      await page.getByTestId(sibling.reject).waitFor();
      await page.getByTestId(sibling.accept).waitFor();
      await page.getByTestId(own.restore).waitFor();
      assert.equal(await page.getByTestId(own.rejected).innerText(), lang === "it" ? "Rifiutata" : "Rechazada");
      await waitDismissed(type, true);
      const rejected = await persisted();
      assert.deepEqual(draftValue(rejected, siblingType(type)), siblingBefore, "only the selected proposal block changes");
      assert.equal(rejected.replace(/<NEXTFORM_(?:OPPORTUNITY|ACTIVITY)_DRAFT>[\s\S]*?<\/NEXTFORM_(?:OPPORTUNITY|ACTIVITY)_DRAFT>/g, "").trim(), proseBefore);

      await page.reload();
      await page.getByTestId(`button-review-lead-qualifier-proposal-${messageId}`).click();
      await page.getByTestId(own.rejected).waitFor();
      await page.getByTestId(sibling.pending).waitFor();
      await page.getByTestId(own.restore).waitFor();
      assert.equal(await page.getByTestId(own.restore).innerText(), lang === "it" ? "Ripristina proposta" : "Restablecer propuesta");
      assert.equal(await page.getByTestId(own.reject).count(), 0);

      if (failRestore) {
        failSaves = true;
        await page.getByTestId(own.restore).click();
        await page.getByTestId("text-agent-proposal-save-error").waitFor();
        await page.getByTestId(own.pending).waitFor();
        assert.equal(await dismissedIn(type), true, "failed restore stays rejected on the server");
        assert.ok(await localCount() > 0);
        await page.reload();
        await page.getByTestId(`button-review-lead-qualifier-proposal-${messageId}`).click();
        await page.getByTestId(own.pending).waitFor();
        await page.getByTestId("text-proposal-local-draft").waitFor();
        failSaves = false;
        await page.getByTestId("button-retry-agent-proposal-save").click();
        await page.getByTestId("text-agent-proposal-save-error").waitFor({ state: "hidden" });
      } else {
        await page.getByTestId(own.restore).click();
      }
      await waitDismissed(type, false);
      assert.equal(await dismissedIn(siblingType(type)), false);
      assert.equal(crmMutations, 0, "status changes never call CRM mutation endpoints");

      await page.reload();
      await page.getByTestId(`button-review-lead-qualifier-proposal-${messageId}`).click();
      await page.getByTestId(own.pending).waitFor();
      await page.getByTestId(sibling.pending).waitFor();
      assert.equal(await page.getByTestId(own.rejected).count(), 0);
      assert.equal(await dismissedIn(type), false);
    };
    await page.keyboard.press("Escape");
    await page.getByTestId("dialog-lead-approved-next-steps").waitFor({ state: "hidden" });
    await page.getByTestId("button-lang-it").first().click();
    await runStatusCycle("OPPORTUNITY", "it", true);
    await runStatusCycle("ACTIVITY", "it");
    await page.keyboard.press("Escape");
    await page.getByTestId("button-lang-es").first().click();
    await runStatusCycle("OPPORTUNITY", "es");
    await runStatusCycle("ACTIVITY", "es");
    assert.equal(crmMutations, 0);
    assert.equal(writes, 0);
    assert.equal(generation, 0);
    console.log("PASS #102/#103 authenticated browser: opportunity/activity rejection and restore persist after refresh in IT/ES; errors, sibling state, CRM writes and generation guarded.");

    mark("proposal recovery: Spanish feedback and unavailable local storage");
    await page.keyboard.press("Escape");
    await page.getByTestId("button-lang-es").first().click();
    await page.getByTestId(`button-review-lead-qualifier-proposal-${messageId}`).click();
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      (globalThis as any).__restoreStorage = () => { Storage.prototype.setItem = original; };
      Storage.prototype.setItem = function(k: string, v: string) {
        if (k.startsWith('nextform:proposal-recovery:')) throw new DOMException('fixture full', 'QuotaExceededError');
        return original.call(this, k, v);
      };
    });
    failSaves = true;
    await field().fill("Draft Without Storage");
    await page.getByTestId("text-proposal-storage-error").waitFor();
    assert.match(await page.getByTestId("text-proposal-storage-error").innerText(), /Recuperación local no disponible/);
    await page.evaluate(() => { (globalThis as any).__restoreStorage(); });
    await field().fill("Private Unsynced Owner Draft");
    await page.waitForTimeout(600);
    assert.ok(await localCount() > 0);
    console.log("PASS #105 browser: Spanish recovery/storage warning, no false persisted success when storage fails.");

    mark("proposal recovery: logout and second-account isolation");
    // End the real fixture session; then navigate through auth status to clear
    // the authenticated UI and recovery ownership just like a closed/reopened tab.
    await page.request.post(`${origin}/api/auth/logout`, { headers });
    await page.goto(`${origin}/sign-in`);
    await page.getByLabel(/^(Email|Correo electrónico)$/).waitFor();
    assert.equal(await localCount(), 0);
    const bEmail = `recovery-b-${randomUUID()}@example.test`;
    const bId = randomUUID();
    await db.query(`INSERT INTO nextform_auth_users(id,email,password_hash,role)
      SELECT $1,$2,password_hash,'owner' FROM nextform_auth_users WHERE id=$3`, [bId, bEmail, uid]);
    const login = await page.request.post(`${origin}/api/auth/login`, {
      headers, data: { email: bEmail, password: credentials.password },
    });
    assert.equal(login.status(), 200);
    const intrusion = await page.request.get(`${origin}/api/agents/${agentId}/chat`);
    assert.equal(intrusion.status(), 404);
    const ownerContent = await persisted();
    const forbiddenProposalUpdate = await page.request.patch(`${origin}/api/agents/${agentId}/chat/messages/${messageId}/proposal`, {
      headers,
      data: {
        leadId,
        expectedContent: ownerContent,
        content: ownerContent.replace("Synthetic need", "Unauthorized synthetic change"),
      },
    });
    assert.equal(forbiddenProposalUpdate.status(), 404, "another user cannot restore or edit the owner's proposal");
    assert.equal(await persisted(), ownerContent, "denied proposal updates do not change the owner's message");
    await page.goto(chatUrl);
    assert.equal(await page.getByText("Private Unsynced Owner Draft", { exact: true }).count(), 0);
    assert.equal(await localCount(), 0);
    assert.equal(writes, 0);
    assert.equal(generation, 0);
    console.log("PASS #105 browser: real logout/account switch clears drafts; other account denied; zero CRM creation/generation requests.");
  } finally {
    await db.end();
  }
}
