import { and, desc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { GetIntegrationHubResponse } from "@workspace/api-zod";
import { db, socialAccounts, socialConnectionStates } from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { openAIProvider } from "../lib/aiProvider";
import { AI_MODELS } from "../lib/aiModels";
import { getBusinessProviderHealth } from "../lib/businessSearchProviders";
import { settings } from "../lib/workspace";

const router: IRouter = Router();
router.use(privateAccess);

function safeProviderError(value: string | null | undefined): string | null {
  if (!value) return null;
  return /^[A-Z0-9_]{2,80}$/.test(value) ? value : "PROVIDER_ERROR";
}

router.get("/ai/models", async (_req, res): Promise<void> => {
  res.json({
    keyConfigured: openAIProvider.configured(),
    models: AI_MODELS,
  });
});

router.get("/integration-hub", async (req, res): Promise<void> => {
  const uid = userId(req);
  const [prefs, instagramState, instagramAccounts, tiktokState] = await Promise.all([
    settings(uid),
    db.select().from(socialConnectionStates).where(and(
      eq(socialConnectionStates.userId, uid),
      eq(socialConnectionStates.platform, "instagram"),
    )),
    db.select().from(socialAccounts).where(eq(socialAccounts.userId, uid))
      .orderBy(desc(socialAccounts.updatedAt)),
    db.select().from(socialConnectionStates).where(and(
      eq(socialConnectionStates.userId, uid),
      eq(socialConnectionStates.platform, "tiktok"),
    )),
  ]);
  const instagram = instagramState[0];
  const instagramAccountsForProvider = instagramAccounts.filter((account) => account.platform === "instagram");
  const tiktok = tiktokState[0];
  const openStreetMapHealth = getBusinessProviderHealth();
  const openAIStatus = !openAIProvider.configured() ? "not_connected"
    : prefs.lastTest.startsWith("ok:") ? "connected"
      : prefs.lastTestError ? "error" : "configured";
  const connectedInstagram = instagramAccountsForProvider.length > 0 &&
    instagramAccountsForProvider.some((account) => account.status === "connected");
  const instagramStatus = connectedInstagram ? "connected"
    : instagram?.status === "error" ? "error" : "not_connected";
  const integrationStatus = (state?: string): "connected" | "not_connected" | "error" =>
    state === "connected" ? "connected" : state === "error" ? "error" : "not_connected";

  const providers = [
    {
      id: "openai",
      status: openAIStatus,
      authMethod: "secret",
      scopes: ["OPENAI_API_KEY in Replit Secrets"],
      lastSync: prefs.lastTest.startsWith("ok:") ? prefs.lastTest.slice(3) : null,
      lastError: safeProviderError(prefs.lastTestError),
      revocable: false,
    },
    {
      id: "email",
      status: "not_connected",
      authMethod: "oauth",
      scopes: ["Email draft/read permissions (future connector)"],
      lastSync: null,
      lastError: null,
      revocable: false,
    },
    {
      id: "outlook_calendar",
      status: "not_connected",
      authMethod: "oauth",
      scopes: ["Calendars.ReadWrite"],
      lastSync: null,
      lastError: null,
      revocable: false,
    },
    {
      id: "google_calendar",
      status: "not_connected",
      authMethod: "oauth",
      scopes: ["calendar.events"],
      lastSync: null,
      lastError: null,
      revocable: false,
    },
    {
      id: "whatsapp",
      status: "not_connected",
      authMethod: "oauth",
      scopes: ["WhatsApp Business messaging (future connector)"],
      lastSync: null,
      lastError: null,
      revocable: false,
    },
    {
      id: "instagram",
      status: instagramStatus,
      authMethod: "oauth",
      scopes: ["instagram_business_basic", "instagram_business_manage_insights"],
      lastSync: instagram?.lastSyncedAt?.toISOString() ??
        instagramAccountsForProvider[0]?.lastSyncedAt?.toISOString() ?? null,
      lastError: safeProviderError(instagram?.lastError),
      revocable: connectedInstagram,
    },
    {
      id: "tiktok",
      status: integrationStatus(tiktok?.status),
      authMethod: "oauth",
      scopes: ["user.info.basic", "video.list (future connector)"],
      lastSync: tiktok?.lastSyncedAt?.toISOString() ?? null,
      lastError: safeProviderError(tiktok?.lastError),
      revocable: tiktok?.status === "connected",
    },
    {
      id: "openstreetmap",
      status: openStreetMapHealth.availability === "unavailable" ? "error" : "available",
      authMethod: "public_api",
      scopes: ["Nominatim geocoding", "Overpass public business data", "ODbL attribution required"],
      lastSync: openStreetMapHealth.checkedAt,
      lastError: safeProviderError(openStreetMapHealth.errorCode),
      revocable: false,
    },
    {
      id: "google_places",
      status: "not_connected",
      authMethod: "api_key",
      scopes: ["Requires a configured Google Places API key; no requests are made"],
      lastSync: null,
      lastError: null,
      revocable: false,
    },
    {
      id: "api_webhook",
      status: "available",
      authMethod: "api_key",
      scopes: ["events:read", "leads:write"],
      lastSync: null,
      lastError: null,
      revocable: false,
    },
  ];
  res.json(GetIntegrationHubResponse.parse({ providers }));
});

router.post("/integration-hub/:provider/revoke", async (req, res): Promise<void> => {
  if (req.params.provider !== "instagram") {
    res.status(404).json({ error: "NOT_FOUND" });
    return;
  }
  const uid = userId(req);
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.update(socialAccounts).set({
      status: "not_connected",
      accessTokenCiphertext: null,
      accessTokenIv: null,
      accessTokenTag: null,
      tokenExpiresAt: null,
      updatedAt: now,
    }).where(and(
      eq(socialAccounts.userId, uid),
      eq(socialAccounts.platform, "instagram"),
    ));
    await tx.insert(socialConnectionStates).values({
      userId: uid,
      platform: "instagram",
      status: "not_connected",
      lastError: null,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [socialConnectionStates.userId, socialConnectionStates.platform],
      set: { status: "not_connected", lastError: null, tokenExpiresAt: null, updatedAt: now },
    });
  });
  const [latest] = await db.select({ lastSyncedAt: socialConnectionStates.lastSyncedAt })
    .from(socialConnectionStates).where(and(
      eq(socialConnectionStates.userId, uid),
      eq(socialConnectionStates.platform, "instagram"),
    ));
  res.json({
    id: "instagram",
    status: "not_connected",
    authMethod: "oauth",
    scopes: ["instagram_business_basic", "instagram_business_manage_insights"],
    lastSync: latest?.lastSyncedAt?.toISOString() ?? null,
    lastError: null,
    revocable: false,
  });
});

export default router;
