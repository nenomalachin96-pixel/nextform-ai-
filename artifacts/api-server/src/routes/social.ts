import { Router, type IRouter } from "express";
import { and, asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  CreateSocialQueueItemBody, ListSocialConnectionsResponseItem,
  ListSocialQueueResponseItem, PublishSocialQueueItemBody, UpdateSocialQueueItemBody,
} from "@workspace/api-zod";
import { db, socialAccounts, socialQueueItems } from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, record } from "../lib/workspace";
import {
  socialProviderFor, socialProviderName, type SocialPlatform,
} from "../lib/social-provider";

const router: IRouter = Router();
const platforms: SocialPlatform[] = ["instagram", "tiktok"];
router.use(privateAccess);

function platformValue(value: string): SocialPlatform {
  if (value === "instagram" || value === "tiktok") return value;
  return fail(400, "INVALID_SOCIAL_PLATFORM");
}

function toQueueItem(row: typeof socialQueueItems.$inferSelect) {
  return ListSocialQueueResponseItem.parse({
    id: row.id,
    draftId: row.draftId,
    platform: row.platform,
    accountId: row.accountId,
    status: row.status,
    scheduledAt: row.scheduledAt?.toISOString() ?? null,
    externalPostId: row.externalPostId,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    metrics: row.metrics,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

async function connectionsFor(uid: string) {
  const rows = await db.select().from(socialAccounts).where(eq(socialAccounts.userId, uid));
  return ListSocialConnectionsResponseItem.array().parse(platforms.map((platform) => {
    const accounts = rows.filter((row) => row.platform === platform);
    const provider = socialProviderName(platform);
    const status = accounts.length
      ? (provider ? "connected" : "provider_unavailable")
      : "not_connected";
    const latest = accounts
      .map((account) => account.lastSyncedAt)
      .filter((date): date is Date => date !== null)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      platform,
      status,
      provider,
      accounts: accounts.map((account) => ({
        id: account.id,
        platform,
        externalAccountId: account.externalAccountId,
        accountName: account.accountName,
        status: account.status,
        connectedAt: account.connectedAt?.toISOString() ?? null,
        lastSyncedAt: account.lastSyncedAt?.toISOString() ?? null,
        metrics: account.metrics,
      })),
      lastSyncedAt: latest?.toISOString() ?? null,
      metrics: accounts.length === 1 ? accounts[0].metrics : null,
    };
  }));
}

router.get("/social/connections", async (req, res) => {
  res.json(await connectionsFor(userId(req)));
});

router.post("/social/connections/:platform/sync", async (req, res) => {
  const uid = userId(req);
  const platform = platformValue(req.params.platform);
  const provider = socialProviderFor(platform);
  const profile = await provider.syncProfile(platform);
  const now = new Date();
  const id = randomUUID();

  await db.insert(socialAccounts).values({
    userId: uid,
    id,
    platform,
    externalAccountId: profile.externalAccountId,
    accountName: profile.accountName,
    status: "connected",
    connectedAt: now,
    lastSyncedAt: now,
    metrics: profile.metrics,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: [socialAccounts.userId, socialAccounts.platform, socialAccounts.externalAccountId],
    set: {
      accountName: profile.accountName,
      status: "connected",
      lastSyncedAt: now,
      metrics: profile.metrics,
      updatedAt: now,
    },
  });
  res.json((await connectionsFor(uid)).find((connection) => connection.platform === platform));
});

router.get("/social/queue", async (req, res) => {
  const rows = await db.select().from(socialQueueItems)
    .where(eq(socialQueueItems.userId, userId(req)))
    .orderBy(asc(socialQueueItems.scheduledAt), asc(socialQueueItems.createdAt));
  res.json(rows.map(toQueueItem));
});

router.post("/social/queue", async (req, res) => {
  const uid = userId(req);
  const input = CreateSocialQueueItemBody.parse(req.body);
  const platform = platformValue(input.platform);
  const draft = await record(uid, input.draftId);
  if (draft.kind !== "draft" || !draft.content?.trim()) fail(400, "SOCIAL_DRAFT_REQUIRED");
  if (input.accountId) {
    const [account] = await db.select().from(socialAccounts)
      .where(and(eq(socialAccounts.userId, uid), eq(socialAccounts.id, input.accountId)));
    if (!account || account.platform !== platform || account.status !== "connected") {
      fail(400, "SOCIAL_ACCOUNT_NOT_CONNECTED");
    }
  }
  const scheduledAt = input.scheduledAt ?? null;
  if (scheduledAt && !Number.isFinite(scheduledAt.getTime())) fail(400, "INVALID_DATE");
  const now = new Date();
  const [row] = await db.insert(socialQueueItems).values({
    userId: uid,
    id: randomUUID(),
    draftId: draft.id,
    platform,
    accountId: input.accountId ?? null,
    status: scheduledAt ? "scheduled" : "draft",
    scheduledAt,
    metrics: {},
    createdAt: now,
    updatedAt: now,
  }).returning();
  res.status(201).json(toQueueItem(row));
});

router.put("/social/queue/:itemId", async (req, res) => {
  const uid = userId(req);
  const input = UpdateSocialQueueItemBody.parse(req.body);
  const [existing] = await db.select().from(socialQueueItems)
    .where(and(eq(socialQueueItems.userId, uid), eq(socialQueueItems.id, req.params.itemId)));
  if (!existing) fail(404, "NOT_FOUND");
  if (existing.status === "published") fail(409, "SOCIAL_ITEM_ALREADY_PUBLISHED");
  const accountId = input.accountId === undefined ? existing.accountId : input.accountId;
  if (accountId) {
    const [account] = await db.select().from(socialAccounts)
      .where(and(eq(socialAccounts.userId, uid), eq(socialAccounts.id, accountId)));
    if (!account || account.platform !== existing.platform || account.status !== "connected") {
      fail(400, "SOCIAL_ACCOUNT_NOT_CONNECTED");
    }
  }
  const scheduledAt = input.scheduledAt ?? null;
  if (scheduledAt && !Number.isFinite(scheduledAt.getTime())) fail(400, "INVALID_DATE");
  const [updated] = await db.update(socialQueueItems).set({
    scheduledAt,
    accountId,
    status: scheduledAt ? "scheduled" : "draft",
    updatedAt: new Date(),
  }).where(and(eq(socialQueueItems.userId, uid), eq(socialQueueItems.id, existing.id))).returning();
  res.json(toQueueItem(updated));
});

router.delete("/social/queue/:itemId", async (req, res) => {
  const uid = userId(req);
  const [existing] = await db.select().from(socialQueueItems)
    .where(and(eq(socialQueueItems.userId, uid), eq(socialQueueItems.id, req.params.itemId)));
  if (!existing) fail(404, "NOT_FOUND");
  if (existing.status === "published") fail(409, "SOCIAL_ITEM_ALREADY_PUBLISHED");
  await db.delete(socialQueueItems)
    .where(and(eq(socialQueueItems.userId, uid), eq(socialQueueItems.id, existing.id)));
  res.sendStatus(204);
});

router.post("/social/queue/:itemId/publish", async (req, res) => {
  const uid = userId(req);
  const input = PublishSocialQueueItemBody.parse(req.body);
  if (!input.confirmed) fail(400, "MANUAL_CONFIRMATION_REQUIRED");
  const [item] = await db.select().from(socialQueueItems)
    .where(and(eq(socialQueueItems.userId, uid), eq(socialQueueItems.id, req.params.itemId)));
  if (!item) fail(404, "NOT_FOUND");
  if (item.status === "published") fail(409, "SOCIAL_ITEM_ALREADY_PUBLISHED");
  if (!item.accountId) fail(409, "SOCIAL_ACCOUNT_NOT_CONNECTED");
  const platform = platformValue(item.platform);
  const provider = socialProviderFor(platform);
  const account = (await db.select().from(socialAccounts)
    .where(and(eq(socialAccounts.userId, uid), eq(socialAccounts.id, item.accountId))))[0];
  if (!account || account.status !== "connected") fail(409, "SOCIAL_ACCOUNT_NOT_CONNECTED");
  const draft = await record(uid, item.draftId);
  if (draft.kind !== "draft" || !draft.content?.trim()) fail(400, "SOCIAL_DRAFT_REQUIRED");

  const published = await provider.publish({
    platform,
    externalAccountId: account.externalAccountId,
    content: draft.content,
  });
  const now = new Date();
  const [updated] = await db.update(socialQueueItems).set({
    status: "published",
    externalPostId: published.externalPostId,
    publishedAt: published.publishedAt,
    metrics: published.metrics,
    updatedAt: now,
  }).where(and(eq(socialQueueItems.userId, uid), eq(socialQueueItems.id, item.id))).returning();
  res.json(toQueueItem(updated));
});

export default router;
