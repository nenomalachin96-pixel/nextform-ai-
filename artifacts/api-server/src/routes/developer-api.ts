import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, isNull, or } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import {
  CreateApiLeadBody,
  CreateApiLeadResponse,
  CreateDeveloperApiKeyBody,
  CreateDeveloperApiKeyResponse,
  CreateDeveloperWebhookBody,
  CreateDeveloperWebhookResponse,
  GetDeveloperWebhookDeliveryStatusResponse,
  UpdateDeveloperWebhookBody,
} from "@workspace/api-zod";
import { apiKeys, apiWebhooks, db, domainEvents, type ApiKeyScope, type AiEventType } from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, isCalendarDate, saveRecord } from "../lib/workspace";
import { encryptWebhookSecret, publishDomainEvent, validateWebhookTarget, webhookWorkerEnabled } from "../lib/webhookDelivery";

const admin: IRouter = Router();
admin.use(privateAccess);
const external: IRouter = Router();

function keyResponse(row: typeof apiKeys.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: row.scopes,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

function webhookResponse(row: typeof apiWebhooks.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    targetUrl: row.targetUrl,
    eventTypes: row.eventTypes,
    enabled: row.enabled,
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    lastStatus: row.lastStatus ?? null,
    lastError: row.lastError ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

admin.get("/developer/api-keys", async (req, res): Promise<void> => {
  const rows = await db.select().from(apiKeys).where(eq(apiKeys.userId, userId(req))).orderBy(desc(apiKeys.createdAt));
  res.json(rows.map(keyResponse));
});

admin.post("/developer/api-keys", async (req, res): Promise<void> => {
  const input = CreateDeveloperApiKeyBody.parse(req.body);
  if (!input.name.trim()) fail(400, "API_KEY_NAME_REQUIRED");
  const uid = userId(req);
  const secret = `nfa_live_${randomBytes(32).toString("base64url")}`;
  const [row] = await db.insert(apiKeys).values({
    id: randomUUID(),
    userId: uid,
    name: input.name.trim(),
    keyHash: createHash("sha256").update(secret).digest("hex"),
    keyPrefix: secret.slice(0, 16),
    scopes: [...new Set(input.scopes)] as ApiKeyScope[],
  }).returning();
  res.status(201).json(CreateDeveloperApiKeyResponse.parse({ key: keyResponse(row), secret }));
});

admin.delete("/developer/api-keys/:keyId", async (req, res): Promise<void> => {
  const [row] = await db.update(apiKeys).set({ revokedAt: new Date() }).where(and(
    eq(apiKeys.userId, userId(req)),
    eq(apiKeys.id, req.params.keyId),
    isNull(apiKeys.revokedAt),
  )).returning();
  if (!row) fail(404, "NOT_FOUND");
  res.json(keyResponse(row));
});

admin.get("/developer/webhooks", async (req, res): Promise<void> => {
  const rows = await db.select().from(apiWebhooks)
    .where(eq(apiWebhooks.userId, userId(req)))
    .orderBy(desc(apiWebhooks.createdAt));
  res.json(rows.map(webhookResponse));
});

admin.get("/developer/webhooks/status", (_req, res): void => {
  res.json(GetDeveloperWebhookDeliveryStatusResponse.parse({ deliveryEnabled: webhookWorkerEnabled() }));
});

admin.post("/developer/webhooks", async (req, res): Promise<void> => {
  const input = CreateDeveloperWebhookBody.parse(req.body);
  if (!input.name.trim()) fail(400, "WEBHOOK_NAME_REQUIRED");
  await validateWebhookTarget(input.targetUrl);
  const secret = `nfw_${randomBytes(32).toString("base64url")}`;
  const encrypted = encryptWebhookSecret(secret);
  const [row] = await db.insert(apiWebhooks).values({
    id: randomUUID(),
    userId: userId(req),
    name: input.name.trim(),
    targetUrl: input.targetUrl,
    eventTypes: [...new Set(input.eventTypes)] as AiEventType[],
    enabled: false,
    signingSecretCiphertext: encrypted.ciphertext,
    signingSecretIv: encrypted.iv,
    signingSecretTag: encrypted.tag,
  }).returning();
  res.status(201).json(CreateDeveloperWebhookResponse.parse({
    webhook: webhookResponse(row),
    signingSecret: secret,
  }));
});

admin.patch("/developer/webhooks/:webhookId", async (req, res): Promise<void> => {
  const input = UpdateDeveloperWebhookBody.parse(req.body);
  if (input.targetUrl) await validateWebhookTarget(input.targetUrl);
  const [row] = await db.update(apiWebhooks).set({
    ...input,
    ...(input.eventTypes ? { eventTypes: [...new Set(input.eventTypes)] as AiEventType[] } : {}),
    updatedAt: new Date(),
  }).where(and(
    eq(apiWebhooks.userId, userId(req)),
    eq(apiWebhooks.id, req.params.webhookId),
  )).returning();
  if (!row) fail(404, "NOT_FOUND");
  res.json(webhookResponse(row));
});

admin.delete("/developer/webhooks/:webhookId", async (req, res): Promise<void> => {
  const [row] = await db.delete(apiWebhooks).where(and(
    eq(apiWebhooks.userId, userId(req)),
    eq(apiWebhooks.id, req.params.webhookId),
  )).returning();
  if (!row) fail(404, "NOT_FOUND");
  res.json(webhookResponse({ ...row, enabled: false }));
});

type ApiKeyContext = { userId: string; scopes: ApiKeyScope[]; keyId: string };
async function authenticateApiKey(req: Request): Promise<ApiKeyContext> {
  const authorization = req.get("authorization") ?? "";
  const match = /^Bearer (nfa_live_[A-Za-z0-9_-]{30,})$/.exec(authorization);
  if (!match) fail(401, "API_KEY_INVALID");
  const keyHash = createHash("sha256").update(match[1]).digest("hex");
  const [row] = await db.select().from(apiKeys).where(and(
    eq(apiKeys.keyHash, keyHash),
    isNull(apiKeys.revokedAt),
  ));
  if (!row) fail(401, "API_KEY_INVALID");
  const context = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(apiKeys).where(and(
      eq(apiKeys.userId, row.userId),
      eq(apiKeys.id, row.id),
      isNull(apiKeys.revokedAt),
    )).for("update");
    if (!current) fail(401, "API_KEY_INVALID");
    const now = new Date();
    const expired = !current.requestWindowStartedAt ||
      now.getTime() - current.requestWindowStartedAt.getTime() >= 60_000;
    const count = expired ? 0 : current.requestCount;
    if (count >= 60) fail(429, "API_KEY_RATE_LIMIT");
    await tx.update(apiKeys).set({
      lastUsedAt: now,
      requestWindowStartedAt: expired ? now : current.requestWindowStartedAt,
      requestCount: count + 1,
    }).where(and(eq(apiKeys.userId, row.userId), eq(apiKeys.id, row.id)));
    return { userId: current.userId, scopes: current.scopes, keyId: current.id };
  });
  return context;
}

function requireScope(context: ApiKeyContext, scope: ApiKeyScope) {
  if (!context.scopes.includes(scope)) fail(403, "API_SCOPE_REQUIRED");
}

external.get("/v1/events", async (req, res): Promise<void> => {
  const context = await authenticateApiKey(req);
  requireScope(context, "events:read");
  const rawLimit = Number(req.query.limit ?? 50);
  const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(rawLimit, 100)) : 50;
  let afterCursor: { date: Date; id: string } | undefined;
  if (typeof req.query.after === "string" && req.query.after) {
    const [cursor] = await db.select({ createdAt: domainEvents.createdAt, id: domainEvents.id }).from(domainEvents).where(and(
      eq(domainEvents.userId, context.userId),
      eq(domainEvents.id, req.query.after),
    ));
    if (!cursor) fail(400, "EVENT_CURSOR_INVALID");
    afterCursor = { date: cursor.createdAt, id: cursor.id };
  }
  const rows = await db.select().from(domainEvents).where(and(
    eq(domainEvents.userId, context.userId),
    afterCursor ? or(
      gt(domainEvents.createdAt, afterCursor.date),
      and(eq(domainEvents.createdAt, afterCursor.date), gt(domainEvents.id, afterCursor.id)),
    ) : undefined,
  )).orderBy(asc(domainEvents.createdAt), asc(domainEvents.id)).limit(limit + 1);
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map((row) => ({
    id: row.id,
    eventType: row.eventType,
    entityType: row.entityType,
    entityId: row.entityId,
    createdAt: row.createdAt.toISOString(),
  }));
  res.json({
    items,
    nextCursor: hasMore ? items.at(-1)?.id ?? null : null,
  });
});

external.post("/v1/leads", async (req, res): Promise<void> => {
  const context = await authenticateApiKey(req);
  requireScope(context, "leads:write");
  const input = CreateApiLeadBody.parse(req.body);
  if (!isCalendarDate(input.nextActionDate)) fail(400, "INVALID_DATE");
  const opportunity = await saveRecord(context.userId, {
    kind: "opportunity",
    title: input.title,
    contact: input.contact,
    email: input.email,
    phone: input.phone,
    website: input.website,
    sector: input.sector,
    area: input.area,
    source: input.source,
    need: input.need,
    estimatedValue: input.estimatedValue,
    probability: input.probability,
    nextAction: input.nextAction,
    nextActionDate: input.nextActionDate,
    notes: input.notes,
    status: "new",
  });
  const eventId = await publishDomainEvent(context.userId, "lead.created", "opportunity", opportunity.id);
  await publishDomainEvent(context.userId, "opportunity.created", "opportunity", opportunity.id);
  res.status(201).json(CreateApiLeadResponse.parse({
    id: opportunity.id,
    eventId,
    createdAt: opportunity.createdAt,
  }));
});

export { admin as developerApiRouter, external as externalApiRouter };
