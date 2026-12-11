import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { z } from "zod";
import {
  db,
  acquisitionStrategies,
  integrationAutomationRuns,
  integrationAutomationRules,
  integrationConnections,
  integrationAuditLogs,
  leadInbox,
  leadInboxMessages,
  opportunityActivities,
  socialAccounts,
  type IntegrationRuleKey,
  type LeadInboxSource,
} from "@workspace/db";
import { CreateRecordBody } from "@workspace/api-zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, records, saveRecord, userLock, type Store } from "../lib/workspace";
import { encryptIntegrationValue, decryptIntegrationValue } from "../lib/integrationSecurity";

const router: IRouter = Router();
router.use(privateAccess);

const RULES: Array<{ id: IntegrationRuleKey; sourceProvider: string }> = [
  { id: "email_request_to_lead", sourceProvider: "email" },
  { id: "qualified_lead_to_opportunity_proposal", sourceProvider: "internal" },
  { id: "won_opportunity_to_onboarding_activity", sourceProvider: "internal" },
  { id: "appointment_request_to_calendar_proposal", sourceProvider: "internal" },
  { id: "social_message_to_lead_inbox", sourceProvider: "social" },
];

const EventInput = z.object({
  provider: z.enum(["email", "instagram", "tiktok", "whatsapp", "website", "api_webhook", "internal"]),
  eventId: z.string().trim().min(1).max(200),
  eventType: z.enum([
    "email.received",
    "social.message_received",
    "lead.qualified",
    "opportunity.won",
    "appointment.requested",
  ]),
  payload: z.record(z.string(), z.unknown()),
});

const UpdateRulesInput = z.object({
  rules: z.array(z.object({
    id: z.enum([
      "email_request_to_lead",
      "qualified_lead_to_opportunity_proposal",
      "won_opportunity_to_onboarding_activity",
      "appointment_request_to_calendar_proposal",
      "social_message_to_lead_inbox",
    ]),
    enabled: z.boolean(),
    paused: z.boolean(),
    retryLimit: z.number().int().min(0).max(3),
  })).min(1).max(5),
});

const PreviewInput = z.object({
  confirmed: z.literal(true),
  acquisitionStrategyId: z.string().trim().min(1).max(200).optional(),
});

function ruleForEvent(eventType: z.infer<typeof EventInput>["eventType"]): IntegrationRuleKey {
  switch (eventType) {
    case "email.received": return "email_request_to_lead";
    case "social.message_received": return "social_message_to_lead_inbox";
    case "lead.qualified": return "qualified_lead_to_opportunity_proposal";
    case "opportunity.won": return "won_opportunity_to_onboarding_activity";
    case "appointment.requested": return "appointment_request_to_calendar_proposal";
  }
}

function sourceFor(provider: string, payload: Record<string, unknown>): LeadInboxSource {
  const raw = provider === "api_webhook" ? payload.source : provider;
  if (raw === "email" || raw === "instagram" || raw === "tiktok" || raw === "whatsapp" || raw === "website") {
    return raw;
  }
  fail(400, "AUTOMATION_SOURCE_INVALID");
}

function safePreview(payload: Record<string, unknown>, eventType: string) {
  const text = (key: string, max: number) => {
    const value = payload[key];
    return typeof value === "string" ? value.trim().slice(0, max) : null;
  };
  const classification = payload.classification && typeof payload.classification === "object"
    ? payload.classification as Record<string, unknown> : null;
  return {
    name: text("name", 160),
    companyName: text("companyName", 200),
    email: text("email", 254),
    phone: text("phone", 40),
    username: text("username", 100),
    subject: text("subject", 300),
    message: text("originalMessage", 800) ?? text("message", 800),
    need: text("need", 1000),
    service: text("interestedService", 300),
    eventType,
    ...(classification?.method === "local_rules" && classification.reason === "commercial_request"
      ? { classification: { method: "local_rules", reason: "commercial_request" } } : {}),
  };
}

function publicRun(row: typeof integrationAutomationRuns.$inferSelect, preview: Record<string, unknown>) {
  return {
    id: row.id,
    ruleId: row.ruleKey,
    provider: row.provider,
    eventType: row.eventType,
    status: row.status,
    preview,
    attempts: row.attempts,
    lastError: row.lastError,
    receivedAt: row.receivedAt.toISOString(),
    confirmedAt: row.confirmedAt?.toISOString() ?? null,
    resultRecordId: row.resultRecordId,
    messageReference: row.provider === "email" && row.eventType === "email.received"
      ? row.externalEventId : null,
  };
}

async function ensureRules(uid: string) {
  await db.insert(integrationAutomationRules).values(RULES.map((rule) => ({
    userId: uid,
    ruleKey: rule.id,
    enabled: false,
    paused: true,
    requireConfirmation: true,
    retryLimit: 2,
  }))).onConflictDoNothing();
  return db.select().from(integrationAutomationRules)
    .where(eq(integrationAutomationRules.userId, uid));
}

function ruleResponse(row: typeof integrationAutomationRules.$inferSelect) {
  return {
    id: row.ruleKey,
    enabled: row.enabled,
    paused: row.paused,
    requireConfirmation: true as const,
    retryLimit: Math.max(0, Math.min(3, row.retryLimit)),
    sourceProvider: RULES.find((item) => item.id === row.ruleKey)?.sourceProvider ?? "internal",
    lastRunAt: null,
  };
}

async function runPreview(uid: string, row: typeof integrationAutomationRuns.$inferSelect) {
  try {
    const payloadText = decryptIntegrationValue(
      row.payloadCiphertext,
      row.payloadIv,
      row.payloadTag,
      `automation-payload:${uid}:${row.provider}:${row.ruleKey}`,
    );
    const payload = JSON.parse(payloadText) as Record<string, unknown>;
    return publicRun(row, safePreview(payload, row.eventType));
  } catch {
    return publicRun(row, { unavailable: true });
  }
}

export async function queueInstagramMessagePreview(
  uid: string,
  externalAccountId: string,
  eventId: string,
  payload: Record<string, unknown>,
) {
  return queueSocialMessagePreview("instagram", uid, externalAccountId, eventId, payload);
}

export async function queueSocialMessagePreview(
  provider: "instagram" | "whatsapp",
  uid: string,
  externalAccountId: string,
  eventId: string,
  payload: Record<string, unknown>,
) {
  const [rule] = await db.select().from(integrationAutomationRules).where(and(
    eq(integrationAutomationRules.userId, uid),
    eq(integrationAutomationRules.ruleKey, "social_message_to_lead_inbox"),
  )).limit(1);
  if (!rule?.enabled || rule.paused || !rule.requireConfirmation) return null;

  const encrypted = encryptIntegrationValue(
    JSON.stringify(payload),
    `automation-payload:${uid}:${provider}:social_message_to_lead_inbox`,
  );
  const now = new Date();
  const id = randomUUID();
  const [inserted] = await db.insert(integrationAutomationRuns).values({
    id,
    userId: uid,
    externalAccountId,
    ruleKey: "social_message_to_lead_inbox",
    provider,
    externalEventId: eventId,
    eventType: "social.message_received",
    status: "awaiting_confirmation",
    preview: {},
    payloadCiphertext: encrypted.ciphertext,
    payloadIv: encrypted.iv,
    payloadTag: encrypted.tag,
    receivedAt: now,
    updatedAt: now,
  }).onConflictDoNothing().returning({ id: integrationAutomationRuns.id });
  const [row] = await db.select().from(integrationAutomationRuns).where(and(
    eq(integrationAutomationRuns.userId, uid),
    eq(integrationAutomationRuns.provider, provider),
    eq(integrationAutomationRuns.ruleKey, "social_message_to_lead_inbox"),
    eq(integrationAutomationRuns.externalAccountId, externalAccountId),
    eq(integrationAutomationRuns.externalEventId, eventId),
  )).limit(1);
  if (!row) fail(500, "AUTOMATION_PREVIEW_FAILED");
  if (inserted) {
    await db.insert(integrationAuditLogs).values({
      id: randomUUID(),
      userId: uid,
      provider,
      action: "automation_preview",
      status: "awaiting_confirmation",
      errorCode: null,
      createdAt: now,
    });
  }
  return { created: Boolean(inserted), preview: await runPreview(uid, row) };
}

router.get("/integration-automations", async (req, res): Promise<void> => {
  const uid = userId(req);
  const rules = await ensureRules(uid);
  const runs = await db.select().from(integrationAutomationRuns)
    .where(eq(integrationAutomationRuns.userId, uid))
    .orderBy(desc(integrationAutomationRuns.receivedAt))
    .limit(50);
  res.json({
    rules: RULES.map((definition) => {
      const row = rules.find((candidate) => candidate.ruleKey === definition.id)!;
      return ruleResponse(row);
    }),
    runs: await Promise.all(runs.map((row) => runPreview(uid, row))),
  });
});

router.put("/integration-automations", async (req, res): Promise<void> => {
  const uid = userId(req);
  const input = UpdateRulesInput.parse(req.body);
  if (new Set(input.rules.map((rule) => rule.id)).size !== input.rules.length) fail(400, "AUTOMATION_RULE_DUPLICATE");
  const now = new Date();
  await ensureRules(uid);
  for (const rule of input.rules) {
    await db.insert(integrationAutomationRules).values({
      userId: uid,
      ruleKey: rule.id,
      enabled: rule.enabled,
      paused: rule.paused,
      requireConfirmation: true,
      retryLimit: rule.retryLimit,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [integrationAutomationRules.userId, integrationAutomationRules.ruleKey],
      set: {
        enabled: rule.enabled,
        paused: rule.paused,
        requireConfirmation: true,
        retryLimit: rule.retryLimit,
        updatedAt: now,
      },
    });
  }
  await db.insert(integrationAuditLogs).values(input.rules.map((rule) => ({
    id: randomUUID(),
    userId: uid,
    provider: "automation",
    action: `rule_update:${rule.id}`,
    status: rule.enabled && !rule.paused ? "enabled_confirmation_required" : "paused",
    errorCode: null,
    createdAt: now,
  })));
  const rows = await db.select().from(integrationAutomationRules)
    .where(eq(integrationAutomationRules.userId, uid));
  const runs = await db.select().from(integrationAutomationRuns)
    .where(eq(integrationAutomationRuns.userId, uid))
    .orderBy(desc(integrationAutomationRuns.receivedAt))
    .limit(50);
  res.json({
    rules: RULES.map((definition) => ruleResponse(rows.find((row) => row.ruleKey === definition.id)!)),
    runs: await Promise.all(runs.map((row) => runPreview(uid, row))),
  });
});

router.post("/integration-automations/events", async (req, res): Promise<void> => {
  const uid = userId(req);
  await ensureRules(uid);
  const input = EventInput.parse(req.body);
  if (Buffer.byteLength(JSON.stringify(input.payload), "utf8") > 32_000) fail(413, "AUTOMATION_EVENT_TOO_LARGE");
  const ruleKey = ruleForEvent(input.eventType);
  const expectedProvider =
    input.eventType === "email.received" ? input.provider === "email" || input.provider === "website" || input.provider === "api_webhook"
      : input.eventType === "social.message_received" ? ["instagram", "tiktok", "whatsapp", "api_webhook"].includes(input.provider)
        : input.provider === "internal" || input.provider === "api_webhook";
  if (!expectedProvider) fail(400, "AUTOMATION_EVENT_PROVIDER_MISMATCH");
  let externalAccountId: string | null = null;
  const [rule] = await db.select().from(integrationAutomationRules).where(and(
    eq(integrationAutomationRules.userId, uid),
    eq(integrationAutomationRules.ruleKey, ruleKey),
  )).limit(1);
  if (!rule?.enabled || rule.paused) fail(409, "AUTOMATION_RULE_PAUSED");
  if (input.provider === "email") {
    const [connection] = await db.select().from(integrationConnections).where(and(
      eq(integrationConnections.userId, uid),
      eq(integrationConnections.provider, "microsoft_graph"),
      eq(integrationConnections.status, "connected"),
    )).limit(1);
    if (!connection) fail(409, "INTEGRATION_NOT_CONNECTED");
    externalAccountId = connection.externalAccountId;
  } else if (input.provider === "instagram" || input.provider === "tiktok" || input.provider === "whatsapp") {
    const internal = input.provider === "instagram" ? "instagram_graph"
      : input.provider === "tiktok" ? "tiktok_business" : "whatsapp_cloud";
    const [connection] = await db.select().from(integrationConnections).where(and(
      eq(integrationConnections.userId, uid),
      eq(integrationConnections.provider, internal),
      eq(integrationConnections.status, "connected"),
    )).limit(1);
    if (!connection) fail(409, input.provider === "tiktok" ? "PROVIDER_PERMISSION_UNAVAILABLE" : "INTEGRATION_NOT_CONNECTED");
    externalAccountId = connection.externalAccountId;
  }
  const encrypted = encryptIntegrationValue(
    JSON.stringify(input.payload),
    `automation-payload:${uid}:${input.provider}:${ruleKey}`,
  );
  const now = new Date();
  const id = randomUUID();
  await db.insert(integrationAutomationRuns).values({
    id,
    userId: uid,
    externalAccountId,
    ruleKey,
    provider: input.provider,
    externalEventId: input.eventId,
    eventType: input.eventType,
    status: "awaiting_confirmation",
    preview: {},
    payloadCiphertext: encrypted.ciphertext,
    payloadIv: encrypted.iv,
    payloadTag: encrypted.tag,
    receivedAt: now,
    updatedAt: now,
  }).onConflictDoNothing();
  const [row] = await db.select().from(integrationAutomationRuns).where(and(
    eq(integrationAutomationRuns.userId, uid),
    eq(integrationAutomationRuns.provider, input.provider),
    eq(integrationAutomationRuns.ruleKey, ruleKey),
    externalAccountId
      ? eq(integrationAutomationRuns.externalAccountId, externalAccountId)
      : isNull(integrationAutomationRuns.externalAccountId),
    eq(integrationAutomationRuns.externalEventId, input.eventId),
  )).limit(1);
  if (!row) fail(500, "AUTOMATION_PREVIEW_FAILED");
  if (row.id === id) {
    await db.insert(integrationAuditLogs).values({
      id: randomUUID(), userId: uid, provider: input.provider, action: "automation_preview",
      status: "awaiting_confirmation", errorCode: null, createdAt: now,
    });
  }
  res.status(row.id === id ? 201 : 200).json(await runPreview(uid, row));
});

async function createLeadPreview(
  uid: string,
  payload: Record<string, unknown>,
  source: LeadInboxSource,
  tx: Store,
  messageReference: string | null = null,
) {
  const value = safePreview(payload, "lead.created");
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const originalMessage = typeof payload.originalMessage === "string"
    ? payload.originalMessage.trim().slice(0, 8000)
    : typeof payload.message === "string" ? payload.message.trim().slice(0, 8000) : "";
  if (!name || !originalMessage) fail(400, "AUTOMATION_REQUIRED_FIELDS_MISSING");
  const email = typeof payload.email === "string" ? payload.email.trim().slice(0, 254) : "";
  const phone = typeof payload.phone === "string" ? payload.phone.trim().slice(0, 40) : "";
  const username = typeof payload.username === "string" ? payload.username.trim().slice(0, 100).replace(/^@+/, "") : "";
  const emailKey = email ? email.normalize("NFKC").toLowerCase() : null;
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneKey = phoneDigits ? phone.trim().startsWith("+") ? `+${phoneDigits}` : phoneDigits : null;
  const usernameKey = username ? username.toLocaleLowerCase() : null;
  if (!emailKey && !phoneKey && !usernameKey) fail(400, "AUTOMATION_CONTACT_REQUIRED");
  const now = new Date();
  const rawReceivedAt = typeof payload.receivedAt === "string" ? Date.parse(payload.receivedAt) : Number.NaN;
  const receivedAt = Number.isFinite(rawReceivedAt) && rawReceivedAt <= now.getTime() + 5 * 60_000
    ? new Date(rawReceivedAt) : now;
  {
    const identityConditions = [
      emailKey ? eq(leadInbox.emailKey, emailKey) : undefined,
      phoneKey ? eq(leadInbox.phoneKey, phoneKey) : undefined,
      usernameKey ? eq(leadInbox.usernameKey, usernameKey) : undefined,
    ].filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));
    const matches = await tx.select().from(leadInbox).where(and(
      eq(leadInbox.userId, uid),
      or(...identityConditions)!,
    ));
    if (matches.length > 1) fail(409, "LEAD_IDENTITY_CONFLICT");
    if (matches[0]) {
      const existing = matches[0];
      await tx.update(leadInbox).set({
        name: existing.name || name,
        companyName: existing.companyName || (typeof payload.companyName === "string" ? payload.companyName.trim().slice(0, 200) : null),
        email: existing.email || (email || null),
        emailKey: existing.emailKey || emailKey,
        phone: existing.phone || (phone || null),
        phoneKey: existing.phoneKey || phoneKey,
        username: existing.username || (username || null),
        usernameKey: existing.usernameKey || usernameKey,
        ...(receivedAt >= existing.lastMessageAt ? {
          lastSource: source,
          lastMessage: originalMessage,
          lastMessageAt: receivedAt,
        } : {}),
        updatedAt: now,
      }).where(and(eq(leadInbox.userId, uid), eq(leadInbox.id, existing.id)));
      await tx.insert(leadInboxMessages).values({
        userId: uid, id: randomUUID(), leadId: existing.id, source, messageReference, receivedAt,
        originalMessage, createdAt: now,
      }).onConflictDoNothing();
      return { id: existing.id, duplicate: true };
    }
    const id = randomUUID();
    await tx.insert(leadInbox).values({
      userId: uid,
      id,
      source,
      receivedAt,
      name,
      companyName: typeof payload.companyName === "string" ? payload.companyName.trim().slice(0, 200) || null : null,
      email: email || null,
      emailKey,
      phone: phone || null,
      phoneKey,
      username: username || null,
      usernameKey,
      originalMessage,
      lastSource: source,
      lastMessage: originalMessage,
      lastMessageAt: receivedAt,
      status: "new",
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(leadInboxMessages).values({
      userId: uid, id: randomUUID(), leadId: id, source, messageReference, receivedAt,
      originalMessage, createdAt: now,
    }).onConflictDoNothing();
    return { id, duplicate: false };
  }
}

router.post("/integration-automations/runs/:runId/confirm", async (req, res): Promise<void> => {
  const confirmation = PreviewInput.parse(req.body);
  const uid = userId(req);
  const [run] = await db.select().from(integrationAutomationRuns).where(and(
    eq(integrationAutomationRuns.userId, uid),
    eq(integrationAutomationRuns.id, req.params.runId),
  )).limit(1);
  if (!run) fail(404, "NOT_FOUND");
  if (run.status === "confirmed" && run.resultRecordId) {
    res.json(await runPreview(uid, run));
    return;
  }
  if (run.status !== "awaiting_confirmation") fail(409, "AUTOMATION_PREVIEW_NOT_PENDING");
  const manualOutlookEmail = run.provider === "email" && run.ruleKey === "email_request_to_lead" &&
    run.eventType === "email.received";
  if (confirmation.acquisitionStrategyId && !manualOutlookEmail) fail(400, "AUTOMATION_STRATEGY_NOT_SUPPORTED");
  if (confirmation.acquisitionStrategyId) {
    const [strategy] = await db.select({ id: acquisitionStrategies.id }).from(acquisitionStrategies).where(and(
      eq(acquisitionStrategies.userId, uid),
      eq(acquisitionStrategies.id, confirmation.acquisitionStrategyId),
    )).limit(1);
    if (!strategy) fail(404, "NOT_FOUND");
  }
  const [rule] = await db.select().from(integrationAutomationRules).where(and(
    eq(integrationAutomationRules.userId, uid),
    eq(integrationAutomationRules.ruleKey, run.ruleKey),
  )).limit(1);
  if (!manualOutlookEmail && (!rule?.enabled || rule.paused || !rule.requireConfirmation)) {
    fail(409, "AUTOMATION_RULE_PAUSED");
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(decryptIntegrationValue(
      run.payloadCiphertext,
      run.payloadIv,
      run.payloadTag,
      `automation-payload:${uid}:${run.provider}:${run.ruleKey}`,
    )) as Record<string, unknown>;
  } catch {
    fail(500, "AUTOMATION_PAYLOAD_UNAVAILABLE");
  }
  try {
    const result = await db.transaction(async (tx) => {
      await userLock(tx, uid);
      const [current] = await tx.select().from(integrationAutomationRuns).where(and(
        eq(integrationAutomationRuns.userId, uid),
        eq(integrationAutomationRuns.id, run.id),
      )).limit(1);
      if (!current) fail(404, "NOT_FOUND");
      if (current.status === "confirmed" && current.resultRecordId) return current.resultRecordId;
      if (current.status !== "awaiting_confirmation") fail(409, "AUTOMATION_PREVIEW_NOT_PENDING");
      let recordId: string | null = null;
      if (run.ruleKey === "email_request_to_lead" || run.ruleKey === "social_message_to_lead_inbox") {
        const leadResult = await createLeadPreview(
          uid,
          payload,
          sourceFor(run.provider, payload),
          tx,
          manualOutlookEmail ? run.externalEventId : null,
        );
        recordId = leadResult.id;
        if (manualOutlookEmail && confirmation.acquisitionStrategyId) {
          await tx.update(leadInbox).set({
            acquisitionStrategyId: confirmation.acquisitionStrategyId,
            updatedAt: new Date(),
          }).where(and(eq(leadInbox.userId, uid), eq(leadInbox.id, leadResult.id)));
        }
      } else if (run.ruleKey === "qualified_lead_to_opportunity_proposal") {
        const leadId = typeof payload.leadId === "string" ? payload.leadId : null;
        const lead = leadId ? (await tx.select().from(leadInbox).where(and(
          eq(leadInbox.userId, uid), eq(leadInbox.id, leadId),
        )).limit(1))[0] : undefined;
        if (leadId && !lead) fail(404, "NOT_FOUND");
        if (lead?.opportunityId) {
          recordId = lead.opportunityId;
        } else {
          const companyName = typeof payload.companyName === "string" ? payload.companyName.trim().slice(0, 200) : lead?.companyName ?? "";
          const contact = typeof payload.contactName === "string" ? payload.contactName.trim().slice(0, 160) : lead?.name ?? "";
          const need = typeof payload.need === "string" ? payload.need.trim().slice(0, 1000) : "";
          if (!companyName || !contact || !need) fail(400, "AUTOMATION_REQUIRED_FIELDS_MISSING");
          const nextAction = typeof payload.nextAction === "string" && payload.nextAction.trim()
            ? payload.nextAction.trim().slice(0, 300) : "Contattare per definire il prossimo passo";
          const nextActionDate = typeof payload.nextActionDate === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(payload.nextActionDate)
            ? payload.nextActionDate : new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
          const owned = await records(uid, tx);
          const client = lead?.clientId
            ? owned.find((row) => row.id === lead.clientId && row.kind === "client")
            : await saveRecord(uid, CreateRecordBody.parse({
              kind: "client", title: companyName, contact, email: lead?.email ?? payload.email,
              phone: lead?.phone ?? payload.phone, source: lead?.source ?? "manual",
              content: lead?.originalMessage ?? "", 
            }), undefined, tx);
          if (!client) fail(400, "INVALID_CLIENT_REFERENCE");
          const opportunity = await saveRecord(uid, CreateRecordBody.parse({
            kind: "opportunity",
            title: companyName,
            contact,
            email: lead?.email ?? payload.email,
            phone: lead?.phone ?? payload.phone,
            source: lead?.source ?? "manual",
            status: "qualified",
            need,
            interestedService: typeof payload.interestedService === "string" ? payload.interestedService.slice(0, 300) : undefined,
            estimatedValue: typeof payload.estimatedValue === "number" ? Math.max(0, payload.estimatedValue) : 0,
            probability: typeof payload.probability === "number" ? Math.max(0, Math.min(100, Math.round(payload.probability))) : 25,
            nextAction,
            nextActionDate,
            content: lead?.originalMessage ?? "",
            clientId: client.id,
          }), undefined, tx);
          recordId = opportunity.id;
          if (lead) await tx.update(leadInbox).set({
            status: "qualified", clientId: client.id, opportunityId: opportunity.id, updatedAt: new Date(),
          }).where(and(eq(leadInbox.userId, uid), eq(leadInbox.id, lead.id)));
        }
      } else {
        const opportunityId = typeof payload.opportunityId === "string" ? payload.opportunityId : "";
        const owned = await records(uid, tx);
        const opportunity = owned.find((item) => item.id === opportunityId && item.kind === "opportunity");
        if (!opportunity) fail(400, "INVALID_OPPORTUNITY_REFERENCE");
        if (run.ruleKey === "won_opportunity_to_onboarding_activity" && opportunity.status !== "won") {
          fail(409, "OPPORTUNITY_NOT_WON");
        }
        const title = run.ruleKey === "won_opportunity_to_onboarding_activity"
          ? "Avviare onboarding cliente"
          : "Proporre una fascia oraria";
        const dueDate = typeof payload.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.dueDate)
          ? payload.dueDate : new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
        const activityId = randomUUID();
        await tx.insert(opportunityActivities).values({
          userId: uid,
          id: activityId,
          opportunityId,
          type: "follow_up",
          title,
          description: run.ruleKey === "appointment_request_to_calendar_proposal"
            ? "Proposta locale; nessun appuntamento è stato creato nel calendario."
            : "Attività locale; nessun messaggio o appuntamento è stato inviato.",
          dueDate,
          status: "open",
          priority: "normal",
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        recordId = activityId;
      }
      const now = new Date();
      await tx.update(integrationAutomationRuns).set({
        status: "confirmed",
        confirmedAt: now,
        resultRecordId: recordId,
        lastError: null,
        updatedAt: now,
      }).where(and(eq(integrationAutomationRuns.userId, uid), eq(integrationAutomationRuns.id, run.id)));
      return recordId;
    });
    const [updated] = await db.select().from(integrationAutomationRuns).where(and(
      eq(integrationAutomationRuns.userId, uid), eq(integrationAutomationRuns.id, run.id),
    )).limit(1);
    await db.insert(integrationAuditLogs).values({
      id: randomUUID(), userId: uid, provider: run.provider, action: "automation_confirm",
      status: "success", errorCode: null, createdAt: new Date(),
    });
    res.json(await runPreview(uid, { ...updated!, resultRecordId: result }));
  } catch (caught) {
    const errorCode = (caught as { code?: unknown })?.code;
    const sanitized = typeof errorCode === "string" && /^[A-Z0-9_]{2,80}$/.test(errorCode)
      ? errorCode : "AUTOMATION_ACTION_FAILED";
    await db.update(integrationAutomationRuns).set({
      status: "failed", attempts: run.attempts + 1, lastError: sanitized, updatedAt: new Date(),
    }).where(and(
      eq(integrationAutomationRuns.userId, uid),
      eq(integrationAutomationRuns.id, run.id),
      eq(integrationAutomationRuns.status, "awaiting_confirmation"),
    ));
    await db.insert(integrationAuditLogs).values({
      id: randomUUID(), userId: uid, provider: run.provider, action: "automation_confirm",
      status: "failed", errorCode: sanitized, createdAt: new Date(),
    });
    throw caught;
  }
});

router.post("/integration-automations/runs/:runId/retry", async (req, res): Promise<void> => {
  const uid = userId(req);
  const [run] = await db.select().from(integrationAutomationRuns).where(and(
    eq(integrationAutomationRuns.userId, uid),
    eq(integrationAutomationRuns.id, req.params.runId),
  )).limit(1);
  if (!run) fail(404, "NOT_FOUND");
  const [rule] = await db.select().from(integrationAutomationRules).where(and(
    eq(integrationAutomationRules.userId, uid),
    eq(integrationAutomationRules.ruleKey, run.ruleKey),
  )).limit(1);
  const manualOutlookReview = run.provider === "email" && run.ruleKey === "email_request_to_lead" &&
    run.eventType === "email.received";
  if (!manualOutlookReview && (!rule?.enabled || rule.paused)) fail(409, "AUTOMATION_RULE_PAUSED");
  const retryLimit = manualOutlookReview ? 2 : rule?.retryLimit ?? 0;
  if (run.status !== "failed" || run.attempts >= retryLimit) fail(409, "AUTOMATION_RETRY_LIMIT");
  const updatedAt = new Date();
  await db.update(integrationAutomationRuns).set({
    status: "awaiting_confirmation",
    lastError: null,
    updatedAt,
  }).where(and(
    eq(integrationAutomationRuns.userId, uid),
    eq(integrationAutomationRuns.id, run.id),
    eq(integrationAutomationRuns.status, "failed"),
  ));
  const [updated] = await db.select().from(integrationAutomationRuns).where(and(
    eq(integrationAutomationRuns.userId, uid), eq(integrationAutomationRuns.id, run.id),
  )).limit(1);
  await db.insert(integrationAuditLogs).values({
    id: randomUUID(), userId: uid, provider: run.provider, action: "automation_retry",
    status: "awaiting_confirmation", errorCode: null, createdAt: updatedAt,
  });
  res.json(await runPreview(uid, updated!));
});

export default router;
