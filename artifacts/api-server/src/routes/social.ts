import { Router, type IRouter } from "express";
import { and, asc, eq, gt, lt } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import {
  CreateSocialQueueItemBody, StartInstagramOAuthResponse,
  ListSocialConnectionsResponseItem, ListSocialQueueResponseItem,
  PublishSocialQueueItemBody, UpdateSocialQueueItemBody,
} from "@workspace/api-zod";
import { db, integrationConnections, socialAccounts, socialConnectionStates, socialOAuthStates, socialQueueItems } from "@workspace/db";
import { decryptProviderToken } from "../lib/integrationProviders";
import { normalizeInstagramUsername } from "../lib/workspace";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, record } from "../lib/workspace";
import {
  socialProviderFor, socialProviderName, type SocialPlatform,
} from "../lib/social-provider";
import {
  decryptInstagramToken, encryptInstagramToken, exchangeAuthorizationCode,
  hashOAuthState, makeAuthorizationUrl,
  discoverInstagramProfile, metaConfigMissing, MetaInstagramError, readInstagramGraphProfile, readInstagramProfile, refreshInstagramToken, safeMetaError,
} from "../lib/metaInstagram";

/** Instagram connected through the integration hub (Facebook Login for Business), if any. */
async function hubInstagramConnection(uid: string) {
  const [row] = await db.select().from(integrationConnections).where(and(
    eq(integrationConnections.userId, uid),
    eq(integrationConnections.provider, "instagram_graph"),
    eq(integrationConnections.status, "connected"),
  ));
  return row?.externalAccountId && row.accessTokenCiphertext ? row : null;
}

const router: IRouter = Router();
const platforms: SocialPlatform[] = ["instagram", "tiktok"];
router.use(privateAccess);

type InstagramConnectionStatus = "connecting" | "connected" | "error";

async function saveInstagramState(
  uid: string,
  status: InstagramConnectionStatus,
  lastError: string | null = null,
  extra: { connectedAt?: Date | null; lastSyncedAt?: Date | null; tokenExpiresAt?: Date | null } = {},
) {
  const now = new Date();
  const [previous] = await db.select().from(socialConnectionStates)
    .where(and(eq(socialConnectionStates.userId, uid), eq(socialConnectionStates.platform, "instagram")));
  await db.insert(socialConnectionStates).values({
    userId: uid,
    platform: "instagram",
    status,
    lastError,
    connectedAt: extra.connectedAt === undefined ? previous?.connectedAt ?? null : extra.connectedAt,
    lastSyncedAt: extra.lastSyncedAt === undefined ? previous?.lastSyncedAt ?? null : extra.lastSyncedAt,
    tokenExpiresAt: extra.tokenExpiresAt === undefined ? previous?.tokenExpiresAt ?? null : extra.tokenExpiresAt,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: [socialConnectionStates.userId, socialConnectionStates.platform],
    set: {
      status,
      lastError,
      ...(extra.connectedAt !== undefined ? { connectedAt: extra.connectedAt } : {}),
      ...(extra.lastSyncedAt !== undefined ? { lastSyncedAt: extra.lastSyncedAt } : {}),
      ...(extra.tokenExpiresAt !== undefined ? { tokenExpiresAt: extra.tokenExpiresAt } : {}),
      updatedAt: now,
    },
  });
}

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
  const [rows, storedStates, pendingStates, hub] = await Promise.all([
    db.select().from(socialAccounts).where(eq(socialAccounts.userId, uid)),
    db.select().from(socialConnectionStates).where(eq(socialConnectionStates.userId, uid)),
    db.select().from(socialOAuthStates).where(and(
      eq(socialOAuthStates.userId, uid),
      eq(socialOAuthStates.platform, "instagram"),
      gt(socialOAuthStates.expiresAt, new Date()),
    )),
    hubInstagramConnection(uid),
  ]);
  const missingSecrets = hub ? [] : metaConfigMissing();
  return ListSocialConnectionsResponseItem.array().parse(platforms.map((platform) => {
    // Disconnecting from the integration hub marks rows "not_connected": they are history, not live accounts.
    const accounts = rows.filter((row) => row.platform === platform && (row.status === "connected" || row.status === "error"));
    const storedState = storedStates.find((state) => state.platform === platform);
    const pending = pendingStates.some((state) => state.platform === platform);
    const instagramConfigured = platform === "instagram" && missingSecrets.length === 0;
    const provider = platform === "instagram" ? "Instagram Graph API" : socialProviderName(platform);
    const status = platform === "instagram"
      ? (missingSecrets.length ? "not_configured" :
        hub ? "connected" :
        pending ? "connecting" :
        accounts.some((account) => account.status === "connected") ? "connected" :
        storedState?.status === "error" || accounts.some((account) => account.status === "error") ? "error" :
        "not_connected")
      : accounts.length ? (provider ? "connected" : "provider_unavailable") : "not_connected";
    const latest = accounts
      .map((account) => account.lastSyncedAt)
      .filter((date): date is Date => date !== null)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      platform,
      status,
      provider: platform === "instagram" && !instagramConfigured ? null : provider,
      accounts: accounts.map((account) => ({
        id: account.id,
        platform,
        externalAccountId: account.externalAccountId,
        accountName: account.accountName,
        accountType: account.accountType,
        status: account.status,
        connectedAt: account.connectedAt?.toISOString() ?? null,
        lastSyncedAt: account.lastSyncedAt?.toISOString() ?? null,
        tokenExpiresAt: account.tokenExpiresAt?.toISOString() ?? null,
        metrics: account.metrics,
      })),
      lastSyncedAt: (storedState?.lastSyncedAt ?? latest)?.toISOString() ?? null,
      metrics: accounts.length === 1 ? accounts[0].metrics : null,
      missingSecrets: platform === "instagram" ? missingSecrets : [],
      lastError: platform === "instagram" ? storedState?.lastError ?? null : null,
      tokenExpiresAt: (storedState?.tokenExpiresAt ?? accounts[0]?.tokenExpiresAt)?.toISOString() ?? null,
    };
  }));
}

router.get("/social/connections", async (req, res) => {
  res.json(await connectionsFor(userId(req)));
});

router.post("/social/instagram/oauth/start", async (req, res) => {
  const uid = userId(req);
  if (metaConfigMissing().length) fail(503, "META_NOT_CONFIGURED");
  const rawState = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);
  await db.delete(socialOAuthStates).where(and(
    eq(socialOAuthStates.userId, uid),
    lt(socialOAuthStates.expiresAt, now),
  ));
  await db.insert(socialOAuthStates).values({
    id: randomUUID(),
    userId: uid,
    platform: "instagram",
    stateHash: hashOAuthState(rawState),
    createdAt: now,
    expiresAt,
  });
  await saveInstagramState(uid, "connecting");
  res.json(StartInstagramOAuthResponse.parse({
    authorizationUrl: makeAuthorizationUrl(rawState),
    expiresAt: expiresAt.toISOString(),
  }));
});

router.get("/social/instagram/oauth/callback", async (req, res) => {
  const uid = userId(req);
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!state || state.length > 256) fail(400, "INVALID_OAUTH_STATE");
  const [attempt] = await db.select().from(socialOAuthStates).where(and(
    eq(socialOAuthStates.userId, uid),
    eq(socialOAuthStates.platform, "instagram"),
    eq(socialOAuthStates.stateHash, hashOAuthState(state)),
  ));
  if (!attempt || attempt.expiresAt.getTime() <= Date.now()) fail(400, "INVALID_OAUTH_STATE");
  await db.delete(socialOAuthStates).where(and(
    eq(socialOAuthStates.userId, uid),
    eq(socialOAuthStates.id, attempt.id),
  ));

  const providerError = typeof req.query.error === "string" ? req.query.error : "";
  const code = typeof req.query.code === "string" ? req.query.code : "";
  if (providerError || !code) {
    await saveInstagramState(uid, "error", providerError ? "META_OAUTH_DENIED" : "META_AUTH_CODE_MISSING");
    res.redirect(303, "/connections?instagram=error");
    return;
  }

  try {
    if (metaConfigMissing().length) throw new MetaInstagramError("META_NOT_CONFIGURED");
    const tokens = await exchangeAuthorizationCode(code);
    const profile = await readInstagramProfile(tokens.accessToken);
    const now = new Date();
    const encrypted = encryptInstagramToken(tokens.accessToken);
    const [existing] = await db.select().from(socialAccounts).where(and(
      eq(socialAccounts.userId, uid),
      eq(socialAccounts.platform, "instagram"),
      eq(socialAccounts.externalAccountId, profile.externalAccountId),
    ));
    await db.insert(socialAccounts).values({
      userId: uid,
      id: existing?.id ?? randomUUID(),
      platform: "instagram",
      externalAccountId: profile.externalAccountId,
      accountName: profile.accountName,
      accountType: profile.accountType,
      status: "connected",
      ...encrypted,
      tokenExpiresAt: tokens.expiresAt,
      tokenLastRefreshedAt: now,
      connectedAt: now,
      lastSyncedAt: now,
      metrics: profile.metrics,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [socialAccounts.userId, socialAccounts.platform, socialAccounts.externalAccountId],
      set: {
        accountName: profile.accountName,
        accountType: profile.accountType,
        status: "connected",
        ...encrypted,
        tokenExpiresAt: tokens.expiresAt,
        tokenLastRefreshedAt: now,
        lastSyncedAt: now,
        metrics: profile.metrics,
        updatedAt: now,
      },
    });
    await saveInstagramState(uid, "connected", null, {
      connectedAt: now, lastSyncedAt: now, tokenExpiresAt: tokens.expiresAt,
    });
    res.redirect(303, "/connections?instagram=connected");
  } catch (error) {
    await saveInstagramState(uid, "error", safeMetaError(error));
    res.redirect(303, "/connections?instagram=error");
  }
});

async function syncInstagramFromHub(uid: string, hub: NonNullable<Awaited<ReturnType<typeof hubInstagramConnection>>>) {
  try {
    const token = decryptProviderToken(hub.accessTokenCiphertext, hub.accessTokenIv, hub.accessTokenTag, "instagram_graph");
    const profile = await readInstagramGraphProfile(token, hub.externalAccountId!);
    const now = new Date();
    // Token stays in the integration hub; the social account row only keeps profile and metrics.
    await db.insert(socialAccounts).values({
      userId: uid,
      id: randomUUID(),
      platform: "instagram",
      externalAccountId: profile.externalAccountId,
      accountName: profile.accountName,
      accountType: profile.accountType,
      status: "connected",
      connectedAt: now,
      lastSyncedAt: now,
      metrics: profile.metrics,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [socialAccounts.userId, socialAccounts.platform, socialAccounts.externalAccountId],
      set: {
        accountName: profile.accountName,
        accountType: profile.accountType,
        status: "connected",
        lastSyncedAt: now,
        metrics: profile.metrics,
        updatedAt: now,
      },
    });
    await saveInstagramState(uid, "connected", null, { connectedAt: now, lastSyncedAt: now, tokenExpiresAt: hub.tokenExpiresAt ?? null });
  } catch (error) {
    const code = safeMetaError(error);
    await saveInstagramState(uid, "error", code);
    fail(502, code);
  }
}

async function syncInstagram(uid: string) {
  const hub = await hubInstagramConnection(uid);
  if (hub) return syncInstagramFromHub(uid, hub);
  if (metaConfigMissing().length) fail(503, "META_NOT_CONFIGURED");
  const accounts = await db.select().from(socialAccounts).where(and(
    eq(socialAccounts.userId, uid),
    eq(socialAccounts.platform, "instagram"),
  ));
  if (!accounts.length) fail(409, "INSTAGRAM_NOT_CONNECTED");
  let lastSyncedAt = new Date();
  let tokenExpiresAt: Date | null = null;
  try {
    for (const account of accounts) {
      if (!account.tokenExpiresAt || account.tokenExpiresAt.getTime() <= Date.now()) {
        throw new MetaInstagramError("META_TOKEN_EXPIRED");
      }
      let token = decryptInstagramToken(account);
      let encrypted = null;
      let expiresAt = account.tokenExpiresAt;
      const lastRefresh = account.tokenLastRefreshedAt ?? account.connectedAt ?? new Date(0);
      const canRefresh = Date.now() - lastRefresh.getTime() >= 24 * 60 * 60 * 1000;
      if (expiresAt.getTime() - Date.now() < 7 * 24 * 60 * 60 * 1000 && canRefresh) {
        const refreshed = await refreshInstagramToken(token);
        token = refreshed.accessToken;
        expiresAt = refreshed.expiresAt;
        encrypted = encryptInstagramToken(token);
      }
      const profile = await readInstagramProfile(token);
      const now = new Date();
      lastSyncedAt = now;
      tokenExpiresAt = expiresAt;
      await db.update(socialAccounts).set({
        accountName: profile.accountName,
        accountType: profile.accountType,
        status: "connected",
        ...(encrypted ?? {}),
        tokenExpiresAt: expiresAt,
        tokenLastRefreshedAt: encrypted ? now : account.tokenLastRefreshedAt,
        lastSyncedAt: now,
        metrics: profile.metrics,
        updatedAt: now,
      }).where(and(eq(socialAccounts.userId, uid), eq(socialAccounts.id, account.id)));
    }
  } catch (error) {
    const code = safeMetaError(error);
    await db.update(socialAccounts).set({ status: "error", updatedAt: new Date() })
      .where(and(eq(socialAccounts.userId, uid), eq(socialAccounts.platform, "instagram")));
    await saveInstagramState(uid, "error", code);
    fail(502, code);
  }
  await saveInstagramState(uid, "connected", null, { lastSyncedAt, tokenExpiresAt });
}

router.get("/social/instagram/lookup", async (req, res) => {
  const uid = userId(req);
  const username = normalizeInstagramUsername(typeof req.query.username === "string" ? req.query.username : "");
  if (!username) fail(400, "INVALID_INSTAGRAM_USERNAME");
  const hub = await hubInstagramConnection(uid);
  if (!hub) fail(409, "INSTAGRAM_NOT_CONNECTED");
  try {
    const token = decryptProviderToken(hub.accessTokenCiphertext, hub.accessTokenIv, hub.accessTokenTag, "instagram_graph");
    res.json(await discoverInstagramProfile(token, hub.externalAccountId!, username));
  } catch (error) {
    const code = safeMetaError(error);
    fail(code === "INSTAGRAM_PROFILE_NOT_FOUND" ? 404 : code === "INVALID_INSTAGRAM_USERNAME" ? 400 : 502, code);
  }
});

router.post("/social/connections/:platform/sync", async (req, res) => {
  const uid = userId(req);
  const platform = platformValue(req.params.platform);
  if (platform === "instagram") {
    await syncInstagram(uid);
    res.json((await connectionsFor(uid)).find((connection) => connection.platform === platform));
    return;
  }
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
