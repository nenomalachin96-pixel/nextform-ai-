import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  domainEvents,
  leadInbox,
  leadInboxMessages,
  opportunityStageHistory,
  pool,
  webhookDeliveries,
  workRecords,
  workSettings,
} from "@workspace/db";
import leadInboxRouter from "../src/routes/lead-inbox";
import integrationHubRouter from "../src/routes/integration-hub";

function response() {
  const state: { status: number; body?: unknown } = { status: 200 };
  const res = {
    status(code: number) { state.status = code; return res; },
    json(body: unknown) { state.body = body; return res; },
    sendStatus(code: number) { state.status = code; return res; },
  };
  return { state, res };
}

async function invoke(
  router: any,
  path: string,
  method: "get" | "post" | "patch",
  uid: string,
  body: Record<string, unknown> = {},
  params: Record<string, string> = {},
  query: Record<string, string> = {},
) {
  const layer = router.stack.find((entry: any) => entry.route?.path === path && entry.route?.methods[method]);
  assert.ok(layer, `${method.toUpperCase()} ${path} handler exists`);
  const { state, res } = response();
  const req = {
    authUserId: uid,
    body,
    params,
    query,
    method: method.toUpperCase(),
    get: () => undefined,
    log: { warn() {}, info() {}, error() {} },
  };
  await layer.route.stack[0].handle(req, res, () => {});
  return state;
}

async function main() {
  const uidA = `lead-inbox-test:${randomUUID()}`;
  const uidB = `lead-inbox-test:${randomUUID()}`;
  const previousNodeEnv = process.env.NODE_ENV;
  const previousSessionSecret = process.env.SESSION_SECRET;
  try {
    const first = await invoke(leadInboxRouter, "/lead-inbox", "post", uidA, {
      source: "email",
      name: "Ada B2B",
      companyName: "Northwind Example",
      email: "ada.lead@example.invalid",
      phone: "+34 600 000 001",
      username: "@ada.northwind",
      originalMessage: "Cerco aiuto per qualificare i contatti commerciali.",
    });
    assert.equal(first.status, 201);
    const lead = (first.body as { lead: { id: string; messageCount: number; source: string } }).lead;
    assert.equal(lead.source, "email");
    assert.equal(lead.messageCount, 1);

    const duplicateEmail = await invoke(leadInboxRouter, "/lead-inbox", "post", uidA, {
      source: "instagram",
      name: "Ada Northwind",
      email: "ADA.LEAD@example.invalid",
      originalMessage: "Ho visto i vostri servizi su Instagram.",
    });
    const duplicatePhone = await invoke(leadInboxRouter, "/lead-inbox", "post", uidA, {
      source: "manual",
      name: "Ada B2B",
      phone: "0034 600-000-001",
      originalMessage: "Confermo il numero di telefono.",
    });
    const duplicateUsername = await invoke(leadInboxRouter, "/lead-inbox", "post", uidA, {
      source: "tiktok",
      name: "Ada B2B",
      username: "ADA.NORTHWIND",
      originalMessage: "Vorrei una prima consulenza.",
    });
    for (const duplicate of [duplicateEmail, duplicatePhone, duplicateUsername]) {
      assert.equal(duplicate.status, 200);
      assert.equal((duplicate.body as { duplicate: boolean }).duplicate, true);
      assert.equal((duplicate.body as { lead: { id: string } }).lead.id, lead.id);
    }
    const refreshed = (duplicateUsername.body as { lead: { messageCount: number; source: string; lastSource: string; originalMessage: string; lastMessage: string } }).lead;
    assert.equal(refreshed.messageCount, 4);
    assert.equal(refreshed.source, "email");
    assert.equal(refreshed.lastSource, "tiktok");
    assert.equal(refreshed.originalMessage, "Cerco aiuto per qualificare i contatti commerciali.");
    assert.equal(refreshed.lastMessage, "Vorrei una prima consulenza.");

    const messages = await invoke(leadInboxRouter, "/lead-inbox/:leadId/messages", "get", uidA, {}, { leadId: lead.id });
    assert.equal((messages.body as Array<unknown>).length, 4);
    const listedMessages = messages.body as Array<{
      id: string;
      source: string;
      receivedAt: string | Date;
      originalMessage: string;
      editedAt: string | Date | null;
    }>;
    const manualMessage = listedMessages.find((message) => message.source === "manual");
    const externalMessage = listedMessages.find((message) => message.source === "email");
    assert.ok(manualMessage);
    assert.ok(externalMessage);
    assert.equal(manualMessage.editedAt, null);
    const originalManualDate = new Date(manualMessage.receivedAt).toISOString();
    const manualEdit = await invoke(
      leadInboxRouter,
      "/lead-inbox/:leadId/messages/:messageId",
      "patch",
      uidA,
      {
        originalMessage: "Testo manuale corretto.",
        expectedOriginalMessage: manualMessage.originalMessage,
      },
      { leadId: lead.id, messageId: manualMessage.id },
    );
    assert.equal(manualEdit.status, 200);
    const savedManualMessage = manualEdit.body as typeof manualMessage;
    assert.equal(savedManualMessage.source, "manual");
    assert.equal(savedManualMessage.originalMessage, "Testo manuale corretto.");
    assert.ok(savedManualMessage.editedAt);
    assert.equal(new Date(savedManualMessage.receivedAt).toISOString(), originalManualDate);

    const repeatedEdit = await invoke(
      leadInboxRouter,
      "/lead-inbox/:leadId/messages/:messageId",
      "patch",
      uidA,
      {
        originalMessage: "Testo manuale corretto.",
        expectedOriginalMessage: manualMessage.originalMessage,
      },
      { leadId: lead.id, messageId: manualMessage.id },
    );
    assert.equal((repeatedEdit.body as typeof manualMessage).originalMessage, "Testo manuale corretto.");
    await assert.rejects(
      () => invoke(
        leadInboxRouter,
        "/lead-inbox/:leadId/messages/:messageId",
        "patch",
        uidA,
        { originalMessage: "   ", expectedOriginalMessage: "Testo manuale corretto." },
        { leadId: lead.id, messageId: manualMessage.id },
      ),
      { code: "MESSAGE_REQUIRED" },
    );
    await assert.rejects(
      () => invoke(
        leadInboxRouter,
        "/lead-inbox/:leadId/messages/:messageId",
        "patch",
        uidA,
        { originalMessage: "Testo concorrente.", expectedOriginalMessage: manualMessage.originalMessage },
        { leadId: lead.id, messageId: manualMessage.id },
      ),
      { code: "MESSAGE_EDIT_CONFLICT" },
    );
    await assert.rejects(
      () => invoke(
        leadInboxRouter,
        "/lead-inbox/:leadId/messages/:messageId",
        "patch",
        uidB,
        { originalMessage: "Cross-owner edit.", expectedOriginalMessage: manualMessage.originalMessage },
        { leadId: lead.id, messageId: manualMessage.id },
      ),
      { code: "NOT_FOUND" },
    );
    await assert.rejects(
      () => invoke(
        leadInboxRouter,
        "/lead-inbox/:leadId/messages/:messageId",
        "patch",
        uidA,
        { originalMessage: "External message modified.", expectedOriginalMessage: externalMessage.originalMessage },
        { leadId: lead.id, messageId: externalMessage.id },
      ),
      { code: "MESSAGE_NOT_EDITABLE" },
    );

    const concurrentEditBase = (await invoke(
      leadInboxRouter,
      "/lead-inbox/:leadId/messages",
      "get",
      uidA,
      {},
      { leadId: lead.id },
    )).body as typeof listedMessages;
    const latestManualMessage = concurrentEditBase.find((message) => message.id === manualMessage.id);
    assert.ok(latestManualMessage);
    const concurrentEdits = await Promise.allSettled(["Concurrent edit A.", "Concurrent edit B."].map((text) =>
      invoke(
        leadInboxRouter,
        "/lead-inbox/:leadId/messages/:messageId",
        "patch",
        uidA,
        { originalMessage: text, expectedOriginalMessage: latestManualMessage.originalMessage },
        { leadId: lead.id, messageId: manualMessage.id },
      ),
    ));
    assert.equal(concurrentEdits.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(concurrentEdits.filter((result) => result.status === "rejected").length, 1);
    const rejectedConcurrentEdit = concurrentEdits.find((result) => result.status === "rejected");
    assert.equal(
      (rejectedConcurrentEdit as PromiseRejectedResult).reason.code,
      "MESSAGE_EDIT_CONFLICT",
    );

    const afterEdits = (await invoke(
      leadInboxRouter,
      "/lead-inbox/:leadId/messages",
      "get",
      uidA,
      {},
      { leadId: lead.id },
    )).body as typeof listedMessages;
    assert.equal(afterEdits.find((message) => message.id === externalMessage.id)?.originalMessage, externalMessage.originalMessage);
    assert.ok(afterEdits.find((message) => message.id === manualMessage.id)?.editedAt);

    const legacyLeadResponse = await invoke(leadInboxRouter, "/lead-inbox", "post", uidA, {
      source: "manual",
      name: "Legacy manual contact",
      email: `legacy-${randomUUID()}@example.invalid`,
      originalMessage: "Legacy text before editing.",
    });
    const legacyLead = (legacyLeadResponse.body as { lead: { id: string; receivedAt: string | Date } }).lead;
    await db.delete(leadInboxMessages).where(and(
      eq(leadInboxMessages.userId, uidA),
      eq(leadInboxMessages.leadId, legacyLead.id),
    ));
    const legacyReceivedAt = new Date(legacyLead.receivedAt).toISOString();
    const legacyEdit = await invoke(
      leadInboxRouter,
      "/lead-inbox/:leadId/messages/:messageId",
      "patch",
      uidA,
      { originalMessage: "Legacy text after editing.", expectedOriginalMessage: "Legacy text before editing." },
      { leadId: legacyLead.id, messageId: legacyLead.id },
    );
    const materializedLegacyMessage = legacyEdit.body as {
      id: string;
      source: string;
      receivedAt: string | Date;
      originalMessage: string;
      editedAt: string | Date | null;
    };
    assert.equal(materializedLegacyMessage.source, "manual");
    assert.equal(materializedLegacyMessage.originalMessage, "Legacy text after editing.");
    assert.equal(new Date(materializedLegacyMessage.receivedAt).toISOString(), legacyReceivedAt);
    assert.ok(materializedLegacyMessage.editedAt);

    await assert.rejects(
      () => invoke(leadInboxRouter, "/lead-inbox/:leadId/messages", "get", uidB, {}, { leadId: lead.id }),
      { code: "NOT_FOUND" },
    );
    const sameEmailOtherUser = await invoke(leadInboxRouter, "/lead-inbox", "post", uidB, {
      source: "email",
      name: "Other account",
      email: "ada.lead@example.invalid",
      originalMessage: "This belongs to another account.",
    });
    assert.equal(sameEmailOtherUser.status, 201, "Deduplication is scoped to the authenticated owner");

    const statusUpdate = await invoke(leadInboxRouter, "/lead-inbox/:leadId", "patch", uidA, {
      status: "in_review",
      assignedTo: "Stefano",
    }, { leadId: lead.id });
    assert.equal((statusUpdate.body as { status: string }).status, "in_review");
    assert.equal((statusUpdate.body as { assignedTo: string }).assignedTo, "Stefano");

    const linkedOpportunityResponse = await invoke(leadInboxRouter, "/lead-inbox/:leadId/opportunity", "post", uidA, {
      companyName: "Northwind Example",
      contactName: "Ada B2B",
      owner: "owner@example.invalid",
      need: "Qualificare i contatti commerciali",
      interestedService: "Consulenza IA",
      estimatedValue: 2500,
      probability: 25,
      nextAction: "Preparare una proposta iniziale",
      nextActionDate: "2026-10-30",
      notes: "Valutare una demo.",
    }, { leadId: lead.id });
    assert.equal(linkedOpportunityResponse.status, 201);
    const linkedOpportunityResult = linkedOpportunityResponse.body as {
      lead: { status: string; clientId: string | null; opportunityId: string };
      opportunity: { id: string; kind: string; title: string; clientId?: string | null; source?: string };
      alreadyLinked: boolean;
    };
    assert.equal(linkedOpportunityResult.alreadyLinked, false);
    assert.equal(linkedOpportunityResult.lead.status, "qualified");
    assert.equal(linkedOpportunityResult.lead.clientId, null, "creating an opportunity does not create a client");
    assert.equal(linkedOpportunityResult.lead.opportunityId, linkedOpportunityResult.opportunity.id);
    assert.equal(linkedOpportunityResult.opportunity.kind, "opportunity");
    assert.equal(linkedOpportunityResult.opportunity.title, "Northwind Example");
    assert.equal(linkedOpportunityResult.opportunity.source, "email");
    assert.ok(linkedOpportunityResult.opportunity.clientId == null, "the opportunity stays unlinked to a client when none exists");

    const repeatedLinkedOpportunity = await invoke(
      leadInboxRouter,
      "/lead-inbox/:leadId/opportunity",
      "post",
      uidA,
      { companyName: "Ignored duplicate", need: "Ignored", nextAction: "Ignored", nextActionDate: "2026-10-30" },
      { leadId: lead.id },
    );
    assert.equal(repeatedLinkedOpportunity.status, 200);
    assert.equal((repeatedLinkedOpportunity.body as { alreadyLinked: boolean }).alreadyLinked, true);
    assert.equal(
      (repeatedLinkedOpportunity.body as { opportunity: { id: string } }).opportunity.id,
      linkedOpportunityResult.opportunity.id,
      "repeated submissions return the same linked opportunity",
    );

    const duplicateLeadResponse = await invoke(leadInboxRouter, "/lead-inbox", "post", uidA, {
      source: "manual",
      name: "Ada B2B",
      companyName: "Northwind Example",
      email: "ada.duplicate@example.invalid",
      originalMessage: "Richiesta duplicata per test.",
    });
    const duplicateLead = (duplicateLeadResponse.body as { lead: { id: string } }).lead;
    await assert.rejects(
      () => invoke(leadInboxRouter, "/lead-inbox/:leadId/opportunity", "post", uidA, {
        companyName: "Northwind Example",
        contactName: "Ada B2B",
        need: "Un'esigenza equivalente",
        nextAction: "Ricontattare",
        nextActionDate: "2026-10-30",
      }, { leadId: duplicateLead.id }),
      (error: { code?: string; existingRecordId?: string }) =>
        error.code === "DUPLICATE" && error.existingRecordId === linkedOpportunityResult.opportunity.id,
    );
    const stillUnlinkedDuplicateLead = await db.select().from(leadInbox).where(and(
      eq(leadInbox.userId, uidA),
      eq(leadInbox.id, duplicateLead.id),
    ));
    assert.equal(stillUnlinkedDuplicateLead[0]?.opportunityId, null, "409 rolls back the lead link");

    const integrationHub = await invoke(integrationHubRouter, "/integration-hub", "get", uidA);
    const providers = (integrationHub.body as { providers: Array<{ id: string; status: string; authMethod: string; lastSync: string | null; lastError: string | null }> }).providers;
    for (const id of ["email", "instagram", "tiktok"]) {
      const provider = providers.find((item) => item.id === id);
      assert.ok(provider, `${id} provider is listed`);
      assert.ok(
        ["not_connected", "not_configured"].includes(provider.status),
        `${id} remains inactive until it is connected or its credentials are configured`,
      );
      assert.equal(provider.authMethod, "oauth");
      assert.equal(provider.lastSync, null);
      assert.equal(provider.lastError, null);
    }

    const converted = await invoke(leadInboxRouter, "/lead-inbox/:leadId/convert", "post", uidA, {
      companyName: "Northwind Example",
      contactName: "Ada B2B",
      owner: "owner@example.invalid",
      need: "Qualificare i contatti commerciali",
      interestedService: "Consulenza IA",
      estimatedValue: 2500,
      probability: 25,
      nextAction: "Preparare una proposta iniziale",
      nextActionDate: "2026-10-30",
      notes: "Valutare una demo.",
    }, { leadId: lead.id });
    assert.equal(converted.status, 200);
    const conversion = converted.body as {
      lead: { status: string; source: string; clientId: string; opportunityId: string };
      client: { id: string; kind: string; source?: string; content?: string; owner?: string };
      opportunity: { id: string; kind: string; status?: string; source?: string; content?: string; clientId?: string; owner?: string };
      clientCreated: boolean;
      alreadyConverted: boolean;
    };
    assert.equal(conversion.clientCreated, true);
    assert.equal(conversion.alreadyConverted, false);
    assert.equal(conversion.lead.status, "qualified");
    assert.equal(conversion.lead.source, "email");
    assert.equal(conversion.lead.clientId, conversion.client.id);
    assert.equal(conversion.lead.opportunityId, conversion.opportunity.id);
    assert.equal(conversion.client.kind, "client");
    assert.equal(conversion.opportunity.kind, "opportunity");
    assert.equal(conversion.opportunity.status, "qualified");
    assert.equal(conversion.opportunity.source, "email");
    assert.equal(conversion.opportunity.clientId, conversion.client.id);
    assert.equal(conversion.client.owner, "owner@example.invalid");
    assert.equal(conversion.opportunity.owner, "owner@example.invalid");
    assert.equal(conversion.client.content, "Cerco aiuto per qualificare i contatti commerciali.");
    assert.equal(conversion.opportunity.content, "Cerco aiuto per qualificare i contatti commerciali.");
    assert.equal(conversion.opportunity.id, linkedOpportunityResult.opportunity.id, "qualification attaches a client to the existing opportunity");

    const repeatedConversion = await invoke(leadInboxRouter, "/lead-inbox/:leadId/convert", "post", uidA, {
      companyName: "Ignored because already linked",
      need: "Ignored",
      nextAction: "Ignored",
      nextActionDate: "2026-10-30",
    }, { leadId: lead.id });
    assert.equal((repeatedConversion.body as { alreadyConverted: boolean }).alreadyConverted, true);

    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "lead-inbox-auth-test-session-secret-32-bytes-minimum";
    const { default: app } = await import("../src/app");
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      const unauthenticated = await fetch(`http://127.0.0.1:${address.port}/api/lead-inbox`);
      assert.equal(unauthenticated.status, 401, "Lead inbox remains protected by the application session");
      const unauthenticatedEdit = await fetch(
        `http://127.0.0.1:${address.port}/api/lead-inbox/${lead.id}/messages/${manualMessage.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ originalMessage: "Unauthenticated edit", expectedOriginalMessage: manualMessage.originalMessage }),
        },
      );
      assert.equal(unauthenticatedEdit.status, 401, "Manual message edits remain protected by the application session");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    process.env.NODE_ENV = previousNodeEnv;
    if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSessionSecret;
    await db.delete(webhookDeliveries).where(inArray(webhookDeliveries.userId, [uidA, uidB]));
    await db.delete(domainEvents).where(inArray(domainEvents.userId, [uidA, uidB]));
    await db.delete(leadInboxMessages).where(inArray(leadInboxMessages.userId, [uidA, uidB]));
    await db.delete(leadInbox).where(inArray(leadInbox.userId, [uidA, uidB]));
    await db.delete(opportunityStageHistory).where(inArray(opportunityStageHistory.userId, [uidA, uidB]));
    await db.delete(workRecords).where(inArray(workRecords.userId, [uidA, uidB]));
    await db.delete(workSettings).where(inArray(workSettings.userId, [uidA, uidB]));
    await pool.end();
  }
  console.log("Lead inbox deduplication, conversion, provider status, and account isolation passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
