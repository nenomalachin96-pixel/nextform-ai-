import { randomUUID } from "node:crypto";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateLeadOpportunityBody,
  CreateLeadOpportunityParams,
  CreateLeadOpportunityResponse,
  GetLeadInboxItemParams,
  GetLeadInboxItemResponse,
  ConvertLeadInboxBody,
  ConvertLeadInboxParams,
  ConvertLeadInboxResponse,
  CreateRecordBody,
  ListLeadInboxMessagesParams,
  ListLeadInboxMessagesResponse,
  UpdateLeadInboxMessageBody,
  UpdateLeadInboxMessageParams,
  UpdateLeadInboxMessageResponse,
  ListLeadInboxQueryParams,
  ListLeadInboxResponse,
  ReceiveLeadInboxBody,
  ReceiveLeadInboxResponse,
  UpdateLeadInboxBody,
  UpdateLeadInboxParams,
  UpdateLeadInboxResponse,
} from "@workspace/api-zod";
import {
  db,
  leadInbox,
  leadInboxMessages,
  type LeadInboxSource,
  type LeadInboxStatus,
} from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, records, saveRecord, userLock, type Store } from "../lib/workspace";
import { publishDomainEvent } from "../lib/webhookDelivery";
import {
  getLeadAcquisitionProvenance,
  syncLeadOpportunityProvenance,
} from "../lib/leadAcquisitionProvenance";

const router: IRouter = Router();
router.use(privateAccess);

type LeadAcquisitionProvenanceSummary = Array<{
  scanId: string;
  candidateId: string;
  strategyId: string | null;
  opportunityId: string | null;
}>;

const normalizeEmail = (value?: string | null) =>
  value?.normalize("NFKC").trim().toLocaleLowerCase() || null;
const normalizePhone = (value?: string | null) => {
  if (!value) return null;
  const trimmed = value.normalize("NFKC").trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  return digits;
};
const normalizeUsername = (value?: string | null) =>
  value?.normalize("NFKC").trim().replace(/^@+/, "").toLocaleLowerCase() || null;

async function itemResponse(
  row: typeof leadInbox.$inferSelect,
  store: Store = db,
  messageCount?: number,
  provenance?: LeadAcquisitionProvenanceSummary,
) {
  let countValue = messageCount;
  if (countValue === undefined) {
    const [count] = await store.select({ value: sql<number>`count(*)::int` })
      .from(leadInboxMessages).where(and(
        eq(leadInboxMessages.userId, row.userId),
        eq(leadInboxMessages.leadId, row.id),
      ));
    countValue = Number(count?.value ?? 0);
  }
  const leadProvenance = provenance ?? (await getLeadAcquisitionProvenance(store, row.userId, [row.id])).get(row.id) ?? [];
  return {
    id: row.id,
    source: row.source,
    receivedAt: row.receivedAt.toISOString(),
    name: row.name,
    companyName: row.companyName,
    email: row.email,
    phone: row.phone,
    username: row.username,
    sourceUrl: row.sourceUrl,
    collectedAt: row.collectedAt?.toISOString() ?? null,
    sector: row.sector,
    location: row.location,
    leadScore: row.leadScore,
    originalMessage: row.originalMessage,
    lastSource: row.lastSource,
    lastMessage: row.lastMessage,
    lastMessageAt: row.lastMessageAt.toISOString(),
    status: row.status,
    messageCount: countValue,
    assignedTo: row.assignedTo,
    clientId: row.clientId,
    opportunityId: row.opportunityId,
    acquisitionStrategyId: row.acquisitionStrategyId,
    acquisitionProvenance: leadProvenance,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findLead(uid: string, id: string, store: Store = db) {
  const [lead] = await store.select().from(leadInbox).where(and(
    eq(leadInbox.userId, uid),
    eq(leadInbox.id, id),
  ));
  if (!lead) fail(404, "NOT_FOUND");
  return lead;
}

async function validateLeadRecordLinks(
  uid: string,
  store: Store,
  clientId?: string | null,
  opportunityId?: string | null,
): Promise<void> {
  if (!clientId && !opportunityId) return;
  const ownedRecords = await records(uid, store);
  const client = clientId
    ? ownedRecords.find((row) => row.id === clientId && row.kind === "client")
    : undefined;
  const opportunity = opportunityId
    ? ownedRecords.find((row) => row.id === opportunityId && row.kind === "opportunity")
    : undefined;
  if (clientId && !client) fail(404, "INVALID_CLIENT_REFERENCE");
  if (opportunityId && !opportunity) fail(404, "INVALID_OPPORTUNITY_REFERENCE");
  if (client && opportunity?.clientId && opportunity.clientId !== client.id) {
    fail(409, "LEAD_LINK_MISMATCH");
  }
}

router.get("/lead-inbox", async (req, res): Promise<void> => {
  const uid = userId(req);
  const query = ListLeadInboxQueryParams.parse(req.query);
  const conditions = [eq(leadInbox.userId, uid)];
  if (query.status) conditions.push(eq(leadInbox.status, query.status));
  if (query.source) conditions.push(eq(leadInbox.source, query.source));
  if (query.search?.trim()) {
    const term = `%${query.search.trim()}%`;
    conditions.push(or(
      ilike(leadInbox.name, term),
      ilike(leadInbox.companyName, term),
      ilike(leadInbox.email, term),
      ilike(leadInbox.phone, term),
      ilike(leadInbox.username, term),
      ilike(leadInbox.originalMessage, term),
      ilike(leadInbox.lastMessage, term),
    )!);
  }
  const rows = await db.select().from(leadInbox).where(and(...conditions))
    .orderBy(desc(leadInbox.lastMessageAt), desc(leadInbox.id))
    .limit(query.limit ?? 500).offset(query.offset ?? 0);
  const messageCounts = rows.length ? await db.select({
    leadId: leadInboxMessages.leadId,
    count: sql<number>`count(*)::int`,
  }).from(leadInboxMessages).where(and(
    eq(leadInboxMessages.userId, uid),
    inArray(leadInboxMessages.leadId, rows.map((row) => row.id)),
  )).groupBy(leadInboxMessages.leadId) : [];
  const messageCountByLead = new Map(messageCounts.map((item) => [item.leadId, Number(item.count)]));
  const provenanceByLead = await getLeadAcquisitionProvenance(db, uid, rows.map((row) => row.id));
  const items = await Promise.all(rows.map((lead) =>
    itemResponse(lead, db, messageCountByLead.get(lead.id) ?? 0, provenanceByLead.get(lead.id) ?? []),
  ));
  res.json(ListLeadInboxResponse.parse(items));
});

router.get("/lead-inbox/:leadId", async (req, res): Promise<void> => {
  const { leadId } = GetLeadInboxItemParams.parse(req.params);
  const uid = userId(req);
  const lead = await findLead(uid, leadId);
  res.json(GetLeadInboxItemResponse.parse(await itemResponse(lead)));
});

router.post("/lead-inbox", async (req, res): Promise<void> => {
  const uid = userId(req);
  const input = ReceiveLeadInboxBody.parse(req.body);
  if (input.source === "business_scraper") fail(400, "USE_BUSINESS_SCRAPER_IMPORT");
  if (!input.originalMessage.trim()) fail(400, "MESSAGE_REQUIRED");
  const emailKey = normalizeEmail(input.email);
  const phoneKey = normalizePhone(input.phone);
  const usernameKey = normalizeUsername(input.username);
  if (!emailKey && !phoneKey && !usernameKey) fail(400, "CONTACT_REQUIRED");

  const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
  if (Number.isNaN(receivedAt.getTime()) || receivedAt.getTime() > Date.now() + 5 * 60_000) {
    fail(400, "INVALID_RECEIVED_AT");
  }
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    await validateLeadRecordLinks(uid, tx, input.clientId, input.opportunityId);
    const identityChecks = [
      emailKey ? eq(leadInbox.emailKey, emailKey) : undefined,
      phoneKey ? eq(leadInbox.phoneKey, phoneKey) : undefined,
      usernameKey ? eq(leadInbox.usernameKey, usernameKey) : undefined,
    ].filter((condition): condition is NonNullable<typeof condition> => !!condition);
    const matches = await tx.select().from(leadInbox).where(and(
      eq(leadInbox.userId, uid),
      or(...identityChecks)!,
    ));
    const matchingIds = [...new Set(matches.map((row) => row.id))];
    if (matchingIds.length > 1) fail(409, "LEAD_IDENTITY_CONFLICT");

    if (matchingIds.length === 1) {
      const existing = matches.find((row) => row.id === matchingIds[0])!;
      const latestIsNewer = receivedAt >= existing.lastMessageAt;
      const [updated] = await tx.update(leadInbox).set({
        name: existing.name || input.name.trim(),
        companyName: existing.companyName || input.companyName?.trim() || null,
        email: existing.email || input.email?.trim() || null,
        emailKey: existing.emailKey || emailKey,
        phone: existing.phone || input.phone?.trim() || null,
        phoneKey: existing.phoneKey || phoneKey,
        username: existing.username || input.username?.trim() || null,
        usernameKey: existing.usernameKey || usernameKey,
        ...(latestIsNewer ? {
          lastSource: input.source,
          lastMessage: input.originalMessage,
          lastMessageAt: receivedAt,
        } : {}),
        ...(input.clientId !== undefined ? { clientId: input.clientId } : {}),
        ...(input.opportunityId !== undefined ? { opportunityId: input.opportunityId } : {}),
        updatedAt: now,
      }).where(and(eq(leadInbox.userId, uid), eq(leadInbox.id, existing.id))).returning();
      await tx.insert(leadInboxMessages).values({
        userId: uid,
        id: randomUUID(),
        leadId: existing.id,
        source: input.source,
        receivedAt,
        originalMessage: input.originalMessage,
        createdAt: now,
      });
      return { lead: updated!, duplicate: true };
    }

    const id = randomUUID();
    const [created] = await tx.insert(leadInbox).values({
      userId: uid,
      id,
      source: input.source,
      receivedAt,
      name: input.name.trim(),
      companyName: input.companyName?.trim() || null,
      email: input.email?.trim() || null,
      emailKey,
      phone: input.phone?.trim() || null,
      phoneKey,
      username: input.username?.trim() || null,
      usernameKey,
      originalMessage: input.originalMessage,
      lastSource: input.source,
      lastMessage: input.originalMessage,
      lastMessageAt: receivedAt,
      status: "new",
      clientId: input.clientId ?? null,
      opportunityId: input.opportunityId ?? null,
      createdAt: now,
      updatedAt: now,
    }).returning();
    await tx.insert(leadInboxMessages).values({
      userId: uid,
      id: randomUUID(),
      leadId: id,
      source: input.source,
      receivedAt,
      originalMessage: input.originalMessage,
      createdAt: now,
    });
    return { lead: created!, duplicate: false };
  });

  if (!result.duplicate) {
    try {
      await publishDomainEvent(uid, "lead.created", "lead", result.lead.id);
    } catch {
      req.log.warn({ code: "LEAD_EVENT_PUBLISH_FAILED" }, "Lead event could not be queued");
    }
  }
  res.status(result.duplicate ? 200 : 201).json(ReceiveLeadInboxResponse.parse({
    lead: await itemResponse(result.lead),
    duplicate: result.duplicate,
  }));
});

router.get("/lead-inbox/:leadId/messages", async (req, res): Promise<void> => {
  const { leadId } = ListLeadInboxMessagesParams.parse(req.params);
  const uid = userId(req);
  await findLead(uid, leadId);
  const messages = await db.select().from(leadInboxMessages).where(and(
    eq(leadInboxMessages.userId, uid),
    eq(leadInboxMessages.leadId, leadId),
  )).orderBy(leadInboxMessages.receivedAt);
  res.json(ListLeadInboxMessagesResponse.parse(messages.map((message) => ({
    id: message.id,
    leadId: message.leadId,
    source: message.source,
    receivedAt: message.receivedAt.toISOString(),
    originalMessage: message.originalMessage,
    editedAt: message.editedAt?.toISOString() ?? null,
    messageReference: message.messageReference,
  }))));
});

router.patch("/lead-inbox/:leadId/messages/:messageId", async (req, res): Promise<void> => {
  const { leadId, messageId } = UpdateLeadInboxMessageParams.parse(req.params);
  const input = UpdateLeadInboxMessageBody.parse(req.body);
  if (!input.originalMessage.trim()) fail(400, "MESSAGE_REQUIRED");
  const uid = userId(req);
  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leadInbox).where(and(
      eq(leadInbox.userId, uid),
      eq(leadInbox.id, leadId),
    )).for("update");
    if (!lead) fail(404, "NOT_FOUND");

    const [message] = await tx.select().from(leadInboxMessages).where(and(
      eq(leadInboxMessages.userId, uid),
      eq(leadInboxMessages.leadId, leadId),
      eq(leadInboxMessages.id, messageId),
    )).for("update");

    if (!message) {
      // Older manual leads may render a virtual first-message row from the lead
      // record. Materialize that row on first edit without changing its source/date.
      if (messageId !== leadId) fail(404, "NOT_FOUND");
      if (lead.source !== "manual") fail(403, "MESSAGE_NOT_EDITABLE");
      const existingRows = await tx.select().from(leadInboxMessages).where(and(
        eq(leadInboxMessages.userId, uid),
        eq(leadInboxMessages.leadId, leadId),
      )).orderBy(leadInboxMessages.receivedAt).limit(1).for("update");
      const priorEdit = existingRows.find((row) =>
        row.source === "manual"
        && row.receivedAt.getTime() === lead.receivedAt.getTime()
        && row.editedAt !== null,
      );
      if (priorEdit) {
        if (priorEdit.originalMessage === input.originalMessage) return priorEdit;
        fail(409, "MESSAGE_EDIT_CONFLICT");
      }
      if (existingRows.length) fail(409, "MESSAGE_EDIT_CONFLICT");
      if (lead.originalMessage !== input.expectedOriginalMessage) fail(409, "MESSAGE_EDIT_CONFLICT");

      const [materialized] = await tx.insert(leadInboxMessages).values({
        userId: uid,
        id: randomUUID(),
        leadId,
        source: "manual",
        receivedAt: lead.receivedAt,
        originalMessage: input.originalMessage,
        createdAt: now,
        editedAt: now,
      }).returning();
      await tx.update(leadInbox).set({
        originalMessage: input.originalMessage,
        ...(lead.lastSource === "manual"
          && lead.lastMessageAt.getTime() === lead.receivedAt.getTime()
          && lead.lastMessage === input.expectedOriginalMessage
          ? { lastMessage: input.originalMessage }
          : {}),
        updatedAt: now,
      }).where(and(eq(leadInbox.userId, uid), eq(leadInbox.id, leadId)));
      return materialized;
    }

    if (message.source !== "manual") fail(403, "MESSAGE_NOT_EDITABLE");
    if (message.originalMessage === input.originalMessage) return message;
    if (message.originalMessage !== input.expectedOriginalMessage) fail(409, "MESSAGE_EDIT_CONFLICT");

    const [saved] = await tx.update(leadInboxMessages).set({
      originalMessage: input.originalMessage,
      editedAt: now,
    }).where(and(
      eq(leadInboxMessages.userId, uid),
      eq(leadInboxMessages.leadId, leadId),
      eq(leadInboxMessages.id, messageId),
      eq(leadInboxMessages.source, "manual"),
      eq(leadInboxMessages.originalMessage, input.expectedOriginalMessage),
    )).returning();
    if (!saved) fail(409, "MESSAGE_EDIT_CONFLICT");

    const changes: Partial<typeof leadInbox.$inferInsert> = { updatedAt: now };
    let updateLeadSummary = false;
    if (
      lead.source === "manual"
      && lead.receivedAt.getTime() === message.receivedAt.getTime()
      && lead.originalMessage === input.expectedOriginalMessage
    ) {
      changes.originalMessage = input.originalMessage;
      updateLeadSummary = true;
    }
    if (
      lead.lastSource === message.source
      && lead.lastMessageAt.getTime() === message.receivedAt.getTime()
      && lead.lastMessage === input.expectedOriginalMessage
    ) {
      changes.lastMessage = input.originalMessage;
      updateLeadSummary = true;
    }
    if (updateLeadSummary) {
      await tx.update(leadInbox).set(changes).where(and(
        eq(leadInbox.userId, uid),
        eq(leadInbox.id, leadId),
      ));
    }
    return saved;
  });
  res.json(UpdateLeadInboxMessageResponse.parse({
    id: updated.id,
    leadId: updated.leadId,
    source: updated.source,
    receivedAt: updated.receivedAt.toISOString(),
    originalMessage: updated.originalMessage,
    editedAt: updated.editedAt?.toISOString() ?? null,
    messageReference: updated.messageReference,
  }));
});

router.patch("/lead-inbox/:leadId", async (req, res): Promise<void> => {
  const { leadId } = UpdateLeadInboxParams.parse(req.params);
  const input = UpdateLeadInboxBody.parse(req.body);
  if (Object.keys(input).length === 0) fail(400, "EMPTY_UPDATE");
  const uid = userId(req);
  const updated = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    const existing = await findLead(uid, leadId, tx);
    const ownedRecords = await records(uid, tx);
    const name = input.name === undefined ? existing.name : input.name.trim();
    if (!name) fail(400, "LEAD_NAME_REQUIRED");
    const companyName = input.companyName === undefined ? existing.companyName : input.companyName?.trim() || null;
    const email = input.email === undefined ? existing.email : input.email?.trim() || null;
    const phone = input.phone === undefined ? existing.phone : input.phone?.trim() || null;
    const username = input.username === undefined
      ? existing.username
      : input.username?.trim().replace(/^@+/, "") || null;
    const emailKey = input.email === undefined ? existing.emailKey : normalizeEmail(email);
    const phoneKey = input.phone === undefined ? existing.phoneKey : normalizePhone(phone);
    const usernameKey = input.username === undefined ? existing.usernameKey : normalizeUsername(username);
    const nextClientId = input.clientId === undefined ? existing.clientId : input.clientId;
    const nextOpportunityId = input.opportunityId === undefined ? existing.opportunityId : input.opportunityId;
    if (nextClientId && !ownedRecords.some((row) => row.id === nextClientId && row.kind === "client")) {
      fail(400, "INVALID_CLIENT_REFERENCE");
    }
    const linkedOpportunity = nextOpportunityId
      ? ownedRecords.find((row) => row.id === nextOpportunityId && row.kind === "opportunity")
      : undefined;
    if (nextOpportunityId && !linkedOpportunity) fail(400, "INVALID_OPPORTUNITY_REFERENCE");
    if (linkedOpportunity?.clientId && nextClientId && linkedOpportunity.clientId !== nextClientId) {
      fail(400, "LEAD_LINK_MISMATCH");
    }

    const identityChecks = [
      emailKey ? eq(leadInbox.emailKey, emailKey) : undefined,
      phoneKey ? eq(leadInbox.phoneKey, phoneKey) : undefined,
      usernameKey ? eq(leadInbox.usernameKey, usernameKey) : undefined,
    ].filter((condition): condition is NonNullable<typeof condition> => !!condition);
    if (identityChecks.length) {
      const matches = await tx.select({ id: leadInbox.id }).from(leadInbox).where(and(
        eq(leadInbox.userId, uid),
        or(...identityChecks)!,
      ));
      const duplicateIds = [...new Set(matches.map((row) => row.id).filter((id) => id !== leadId))];
      if (duplicateIds.length > 1) fail(409, "LEAD_IDENTITY_CONFLICT");
      if (duplicateIds.length === 1) fail(409, "DUPLICATE", { existingRecordId: duplicateIds[0] });
    }

    const changes: Partial<typeof leadInbox.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) changes.name = name;
    if (input.companyName !== undefined) changes.companyName = companyName;
    if (input.email !== undefined) {
      changes.email = email;
      changes.emailKey = emailKey;
    }
    if (input.phone !== undefined) {
      changes.phone = phone;
      changes.phoneKey = phoneKey;
    }
    if (input.username !== undefined) {
      changes.username = username;
      changes.usernameKey = usernameKey;
    }
    if (input.status !== undefined) changes.status = input.status as LeadInboxStatus;
    if (input.assignedTo !== undefined) changes.assignedTo = input.assignedTo?.trim() || null;
    if (input.clientId !== undefined) changes.clientId = input.clientId;
    if (input.opportunityId !== undefined) changes.opportunityId = input.opportunityId;
    const [row] = await tx.update(leadInbox).set(changes).where(and(
      eq(leadInbox.userId, uid),
      eq(leadInbox.id, leadId),
    )).returning();
    if (input.opportunityId !== undefined) {
      await syncLeadOpportunityProvenance(tx, uid, leadId, input.opportunityId);
    }
    return row!;
  });
  res.json(UpdateLeadInboxResponse.parse(await itemResponse(updated)));
});

router.post("/lead-inbox/:leadId/opportunity", async (req, res): Promise<void> => {
  const { leadId } = CreateLeadOpportunityParams.parse(req.params);
  const input = CreateLeadOpportunityBody.parse(req.body);
  const uid = userId(req);
  const result = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    const lead = await findLead(uid, leadId, tx);
    if (lead.status === "discarded") fail(409, "LEAD_DISCARDED");
    const ownedRecords = await records(uid, tx);

    if (lead.opportunityId) {
      const opportunity = ownedRecords.find((row) =>
        row.id === lead.opportunityId && row.kind === "opportunity");
      if (!opportunity) fail(409, "LEAD_OPPORTUNITY_LINK_INVALID");
      await syncLeadOpportunityProvenance(tx, uid, leadId, opportunity.id);
      return {
        lead: await itemResponse(lead, tx),
        opportunity,
        alreadyLinked: true,
      };
    }

    const opportunityInput = CreateRecordBody.parse({
      kind: "opportunity",
      title: input.companyName.trim(),
      contact: input.contactName?.trim() || lead.name,
      email: lead.email ?? undefined,
      phone: lead.phone ?? undefined,
      source: lead.source,
      owner: input.owner?.trim() || lead.assignedTo || undefined,
      status: "qualified",
      need: input.need.trim(),
      interestedService: input.interestedService?.trim() || undefined,
      ...(input.estimatedValue !== undefined ? { estimatedValue: input.estimatedValue } : {}),
      probability: input.probability ?? 25,
      nextAction: input.nextAction.trim(),
      nextActionDate: input.nextActionDate.toISOString().slice(0, 10),
      notes: input.notes?.trim() || undefined,
      content: lead.originalMessage,
      ...(lead.clientId ? { clientId: lead.clientId } : {}),
    });
    const opportunity = await saveRecord(uid, opportunityInput, undefined, tx);
    const [linkedLead] = await tx.update(leadInbox).set({
      status: "qualified",
      opportunityId: opportunity.id,
      updatedAt: new Date(),
    }).where(and(
      eq(leadInbox.userId, uid),
      eq(leadInbox.id, leadId),
    )).returning();
    await syncLeadOpportunityProvenance(tx, uid, leadId, opportunity.id);
    return {
      lead: await itemResponse(linkedLead!, tx),
      opportunity,
      alreadyLinked: false,
    };
  });

  if (!result.alreadyLinked) {
    await publishDomainEvent(uid, "opportunity.created", "opportunity", result.opportunity.id);
  }
  res.status(result.alreadyLinked ? 200 : 201).json(CreateLeadOpportunityResponse.parse(result));
});

router.post("/lead-inbox/:leadId/convert", async (req, res): Promise<void> => {
  const { leadId } = ConvertLeadInboxParams.parse(req.params);
  const input = ConvertLeadInboxBody.parse(req.body);
  const uid = userId(req);
  const result = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    const lead = await findLead(uid, leadId, tx);
    const ownedRecords = await records(uid, tx);
    if (lead.status === "discarded") fail(409, "LEAD_DISCARDED");

    if (lead.opportunityId) {
      let opportunity = ownedRecords.find((row) =>
        row.id === lead.opportunityId && row.kind === "opportunity");
      if (!opportunity) fail(409, "LEAD_CONVERSION_LINK_INVALID");
      const existingClientId = lead.clientId ?? opportunity.clientId;
      if (existingClientId && input.clientId && input.clientId !== existingClientId) {
        fail(409, "LEAD_LINK_MISMATCH");
      }
      let client = input.clientId
        ? ownedRecords.find((row) => row.id === input.clientId && row.kind === "client")
        : ownedRecords.find((row) => row.id === existingClientId && row.kind === "client");
      if (input.clientId && !client) fail(400, "INVALID_CLIENT_REFERENCE");
      const clientCreated = !client;
      if (!client) {
        client = await saveRecord(uid, CreateRecordBody.parse({
          kind: "client",
          title: input.companyName.trim(),
          contact: input.contactName?.trim() || lead.name,
          email: lead.email ?? undefined,
          phone: lead.phone ?? undefined,
          source: lead.source,
          content: lead.originalMessage,
          owner: input.owner?.trim() || undefined,
        }), undefined, tx);
      }
      if (opportunity.clientId !== client.id) {
        opportunity = await saveRecord(uid, CreateRecordBody.parse({
          ...opportunity,
          clientId: client.id,
        }), opportunity.id, tx);
      }
      const [linkedLead] = await tx.update(leadInbox).set({
        status: "qualified",
        clientId: client.id,
        opportunityId: opportunity.id,
        updatedAt: new Date(),
      }).where(and(
        eq(leadInbox.userId, uid),
        eq(leadInbox.id, leadId),
      )).returning();
      await syncLeadOpportunityProvenance(tx, uid, leadId, opportunity.id);
      return {
        lead: await itemResponse(linkedLead!, tx),
        opportunity,
        client,
        clientCreated,
        alreadyConverted: !clientCreated,
      };
    }

    let client = input.clientId
      ? ownedRecords.find((row) => row.id === input.clientId && row.kind === "client")
      : undefined;
    if (input.clientId && !client) fail(400, "INVALID_CLIENT_REFERENCE");
    const clientCreated = !client;
    if (!client) {
      const clientInput = CreateRecordBody.parse({
        kind: "client",
        title: input.companyName.trim(),
        contact: input.contactName?.trim() || lead.name,
        email: lead.email ?? undefined,
        phone: lead.phone ?? undefined,
        source: lead.source,
        content: lead.originalMessage,
        owner: input.owner?.trim() || undefined,
      });
      client = await saveRecord(uid, clientInput, undefined, tx);
    }

    const opportunityInput = CreateRecordBody.parse({
      kind: "opportunity",
      title: input.companyName.trim(),
      contact: input.contactName?.trim() || lead.name,
      email: lead.email ?? undefined,
      phone: lead.phone ?? undefined,
      source: lead.source,
      owner: input.owner?.trim() || undefined,
      status: "qualified",
      need: input.need.trim(),
      interestedService: input.interestedService?.trim() || undefined,
      estimatedValue: input.estimatedValue ?? 0,
      probability: input.probability ?? 25,
      nextAction: input.nextAction.trim(),
      nextActionDate: input.nextActionDate.toISOString().slice(0, 10),
      notes: input.notes?.trim() || undefined,
      content: lead.originalMessage,
      clientId: client.id,
    });
    const opportunity = await saveRecord(uid, opportunityInput, undefined, tx);
    const [linkedLead] = await tx.update(leadInbox).set({
      status: "qualified",
      clientId: client.id,
      opportunityId: opportunity.id,
      updatedAt: new Date(),
    }).where(and(
      eq(leadInbox.userId, uid),
      eq(leadInbox.id, leadId),
    )).returning();
    await syncLeadOpportunityProvenance(tx, uid, leadId, opportunity.id);
    return {
      lead: await itemResponse(linkedLead!, tx),
      opportunity,
      client,
      clientCreated,
      alreadyConverted: false,
    };
  });

  if (!result.alreadyConverted) {
    try {
      await publishDomainEvent(uid, "opportunity.created", "opportunity", result.opportunity.id);
    } catch {
      req.log.warn({ code: "LEAD_CONVERSION_EVENT_FAILED" }, "Lead conversion event could not be queued");
    }
  }
  res.json(ConvertLeadInboxResponse.parse(result));
});

export default router;
