import { Router, type IRouter } from "express";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { acquisitionStrategies, agentChatMessages, agentChats, db, documentAttachments, leadInbox, workRecords } from "@workspace/db";
import {
  ListRecordsQueryParams, ListRecordsResponse, CreateRecordBody,
  UpdateRecordBody, UpdateRecordParams, DeleteRecordParams, GetSummaryResponse,
} from "@workspace/api-zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { records, saveRecord, userLock, fail, toRecord } from "../lib/workspace";
import { publishDomainEvent } from "../lib/webhookDelivery";

const router: IRouter = Router();
router.use(privateAccess);
router.get("/records", async (req, res) => {
  const query = ListRecordsQueryParams.parse(req.query);
  const uid = userId(req);
  if (query.limit === undefined && query.offset === undefined) {
    let data = await records(uid);
    if (query.kind) data = data.filter(r => r.kind === query.kind);
    if (query.search) {
      const search = query.search.toLocaleLowerCase();
      data = data.filter(r => [r.title, r.content, r.sector, r.area, r.website, r.email, r.phone, r.source, r.nextStep,
        r.contact, r.notes, r.owner, r.nextAction].some(s => s?.toLocaleLowerCase().includes(search)));
    }
    res.json(ListRecordsResponse.parse(data));
    return;
  }

  const filters = [eq(workRecords.userId, uid)];
  if (query.kind) filters.push(eq(workRecords.kind, query.kind));
  if (query.search?.trim()) {
    const term = `%${query.search.trim()}%`;
    const fields = ["title", "content", "sector", "area", "website", "email", "phone", "source", "nextStep",
      "contact", "notes", "owner", "nextAction"] as const;
    const searchConditions = fields.map((field) =>
      sql`coalesce(${workRecords.payload}->>${sql.raw(`'${field}'`)}, '') ilike ${term}`,
    );
    filters.push(or(...searchConditions)!);
  }
  const rows = await db.select().from(workRecords).where(and(...filters))
    .orderBy(desc(workRecords.updatedAt), desc(workRecords.id))
    .limit(query.limit ?? 50).offset(query.offset ?? 0);
  res.json(ListRecordsResponse.parse(rows.map(toRecord)));
});
router.post("/records", async (req, res) => {
  const uid = userId(req);
  const input = CreateRecordBody.parse(req.body);
  const created = await saveRecord(uid, input);
  if (created.kind === "opportunity") {
    await publishDomainEvent(uid, "lead.created", "opportunity", created.id);
    await publishDomainEvent(uid, "opportunity.created", "opportunity", created.id);
  }
  res.status(201).json(created);
});
router.put("/records/:id", async (req, res) => {
  const { id } = UpdateRecordParams.parse(req.params);
  res.json(await saveRecord(userId(req), UpdateRecordBody.parse(req.body), id));
});
router.delete("/records/:id", async (req, res) => {
  const { id } = DeleteRecordParams.parse(req.params), uid = userId(req);
  await db.transaction(async tx => {
    await userLock(tx, uid);
    const all = await records(uid, tx);
    const target = all.find(r => r.id === id);
    if (!target) fail(404, "NOT_FOUND");
    if (all.some(r => r.clientId === id || r.projectId === id || r.convertedClientId === id || r.sourceOpportunityId === id)) {
      fail(409, "RECORD_IN_USE");
    }
    const [linkedStrategy] = await tx.select({ id: acquisitionStrategies.id }).from(acquisitionStrategies).where(and(
      eq(acquisitionStrategies.userId, uid),
      eq(acquisitionStrategies.projectId, id),
    )).limit(1);
    if (linkedStrategy) fail(409, "RECORD_IN_USE");
    const [linkedPromptStrategy] = await tx.select({ id: acquisitionStrategies.id }).from(acquisitionStrategies).where(and(
      eq(acquisitionStrategies.userId, uid),
      sql`${acquisitionStrategies.data}->'landingPage'->>'promptRecordId' = ${id}`,
    )).limit(1);
    if (linkedPromptStrategy) fail(409, "RECORD_IN_USE");
    const [linkedLead] = await tx.select({ id: leadInbox.id }).from(leadInbox).where(and(
      eq(leadInbox.userId, uid),
      or(eq(leadInbox.clientId, id), eq(leadInbox.opportunityId, id)),
    )).limit(1);
    if (linkedLead) fail(409, "RECORD_IN_USE");
    // Attached files would otherwise be orphaned: hidden from the archive but still in storage.
    const [linkedDocument] = await tx.select({ id: documentAttachments.id }).from(documentAttachments).where(and(
      eq(documentAttachments.userId, uid),
      eq(documentAttachments.entityId, id),
    )).limit(1);
    if (linkedDocument) fail(409, "RECORD_IN_USE");
    if (target.kind === "opportunity") {
      await tx.update(agentChats).set({ opportunityId: null }).where(and(
        eq(agentChats.userId, uid),
        eq(agentChats.opportunityId, id),
      ));
      await tx.update(agentChatMessages).set({ opportunityId: null }).where(and(
        eq(agentChatMessages.userId, uid),
        eq(agentChatMessages.opportunityId, id),
      ));
    }
    await tx.delete(workRecords).where(and(eq(workRecords.id, id), eq(workRecords.userId, uid)));
  });
  res.sendStatus(204);
});
router.get("/summary", async (req, res) => {
  const all = await records(userId(req));
  const count = (kind: string) => all.filter(r => r.kind === kind).length;
  res.json(GetSummaryResponse.parse({
    prompts: count("prompt"), agents: count("agent"), opportunities: count("opportunity"),
    clients: count("client"), projects: count("project"), drafts: count("draft"),
    recent: all.slice(0, 6),
    deadlines: all.filter(r => r.dueDate && !["completed", "done", "archived", "completato", "completado"].includes(r.status ?? ""))
      .sort((a,b) => a.dueDate!.localeCompare(b.dueDate!)).slice(0, 8),
  }));
});
export default router;
