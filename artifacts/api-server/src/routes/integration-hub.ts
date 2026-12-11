import { scheduledOutlookSyncEnabled } from "../lib/outlookEmailSync";
import { and, count, desc, eq, isNotNull } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { GetIntegrationHubResponse } from "@workspace/api-zod";
import {
  db,
  integrationCapabilityStates,
  integrationConnections,
  integrationAutomationRuns,
  socialAccounts,
  socialConnectionStates,
  type AppIntegrationProvider,
  type IntegrationCapabilityId,
} from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { openAIProvider } from "../lib/aiProvider";
import { AI_MODELS } from "../lib/aiModels";
import { getBusinessProviderHealth, isGooglePlacesConfigured } from "../lib/businessSearchProviders";
import { settings } from "../lib/workspace";
import {
  decryptProviderToken,
  INTEGRATION_PROVIDER_CONFIG,
  integrationConfigMissing,
  revokeIntegrationProviderToken,
} from "../lib/integrationProviders";
import { integrationAuditLogs } from "@workspace/db";
import { randomUUID } from "node:crypto";
import { decryptInstagramToken } from "../lib/metaInstagram";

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
  const [prefs, instagramState, instagramAccounts, tiktokState, connections, capabilityStates] = await Promise.all([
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
    db.select().from(integrationConnections).where(eq(integrationConnections.userId, uid)),
    db.select().from(integrationCapabilityStates).where(eq(integrationCapabilityStates.userId, uid)),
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
  const connectionByProvider = new Map(connections.map((item) => [item.provider, item]));
  const providerStatus = (provider: AppIntegrationProvider) => {
    const missing = integrationConfigMissing(provider);
    const connection = connectionByProvider.get(provider);
    return {
      status: missing.length ? "not_configured" : connection?.status ?? "not_connected",
      requiredSecrets: missing,
      lastSync: connection?.lastSyncedAt?.toISOString() ?? null,
      lastError: safeProviderError(connection?.lastError),
      revocable: Boolean(connection?.accessTokenCiphertext),
      accountName: connection?.accountName ?? null,
      grantedScopes: connection?.scopes ?? [],
    };
  };
  const ms = providerStatus("microsoft_graph");
  const microsoftCapability = (capability: IntegrationCapabilityId) => {
    const saved = capabilityStates.find((item) => item.capability === capability);
    const requiredScope = capability === "email" ? "Mail.Read" : "Calendars.ReadWrite";
    const status = saved?.status ?? (!ms.revocable
      ? ms.status === "error" ? "error" : "not_connected"
      : ms.status !== "connected" ? ms.status
        : !ms.grantedScopes.includes(requiredScope) ? "reconnect_required"
          : capability === "email" && connections.find((item) => item.provider === "microsoft_graph")?.lastEmailSyncAt
            ? "connected" : "configured");
    return {
      status,
      lastSync: capability === "email"
        ? connections.find((item) => item.provider === "microsoft_graph")?.lastEmailSyncAt?.toISOString() ?? null
        : saved?.lastCheckedAt?.toISOString() ?? null,
      lastError: safeProviderError(saved?.lastError ?? (status === "error" ? ms.lastError : null)),
      lastErrorContext: safeProviderError(saved?.lastErrorContext ?? null),
      lastAttemptAt: saved?.lastCheckedAt?.toISOString() ?? null,
      lastErrorAt: saved?.lastErrorAt?.toISOString() ?? null,
      retryAfterAt: capability === "email"
        ? connections.find((item) => item.provider === "microsoft_graph")?.emailSyncRetryAfterAt?.toISOString() ?? null
        : null,
      grantedScopes: ms.grantedScopes,
    };
  };
  const emailCapability = microsoftCapability("email");
  const calendarCapability = microsoftCapability("outlook_calendar");
  const [pendingEmailCount] = await db.select({ value: count() }).from(integrationAutomationRuns).where(and(
    eq(integrationAutomationRuns.userId, uid),
    eq(integrationAutomationRuns.provider, "email"),
    eq(integrationAutomationRuns.ruleKey, "email_request_to_lead"),
    eq(integrationAutomationRuns.status, "awaiting_confirmation"),
  ));
  const google = providerStatus("google_calendar");
  const whatsapp = providerStatus("whatsapp_cloud");
  const instagramMessages = providerStatus("instagram_graph");
  const instagramWebhookMissingSecrets = process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN?.trim()
    ? [] : ["INSTAGRAM_WEBHOOK_VERIFY_TOKEN"];
  const instagramWebhookApproved = process.env.INSTAGRAM_WEBHOOKS_APPROVED === "true";
  const instagramReceiverReady = instagramWebhookMissingSecrets.length === 0
    && instagramWebhookApproved
    && instagramMessages.requiredSecrets.length === 0;
  const tiktokBusiness = providerStatus("tiktok_business");

  const providers = [
    {
      id: "openai",
      status: openAIStatus,
      authMethod: "secret",
      scopes: ["OPENAI_API_KEY"],
      grantedScopes: [],
      lastSync: prefs.lastTest.startsWith("ok:") ? prefs.lastTest.slice(3) : null,
      lastError: safeProviderError(prefs.lastTestError),
      revocable: false,
      requiredSecrets: openAIProvider.configured() ? [] : ["OPENAI_API_KEY"],
      callbackUri: null,
      features: ["text_generation", "agent_chat"],
      limitations: [],
      accountName: null,
    },
    {
      id: "email",
      status: emailCapability.status,
      authMethod: "oauth",
      scopes: ["Mail.Read", "User.Read"],
      grantedScopes: emailCapability.grantedScopes,
      lastSync: emailCapability.lastSync,
      lastError: emailCapability.lastError,
      lastErrorContext: emailCapability.lastErrorContext,
      lastAttemptAt: emailCapability.lastAttemptAt,
      lastErrorAt: emailCapability.lastErrorAt,
      retryAfterAt: emailCapability.retryAfterAt,
      automaticSyncEnabled: scheduledOutlookSyncEnabled(),
      manualSyncAvailableAt: (() => {
        const connection = connectionByProvider.get("microsoft_graph");
        const manual = connection?.lastEmailManualSyncAt?.getTime();
        return manual ? new Date(manual + 60_000).toISOString() : null;
      })(),
      syncInProgressUntil: connectionByProvider.get("microsoft_graph")?.emailSyncLeaseUntil?.toISOString() ?? null,
      revocable: ms.revocable,
      requiredSecrets: ms.requiredSecrets,
      callbackUri: INTEGRATION_PROVIDER_CONFIG.microsoft_graph.redirectPath,
      features: ["inbound_email_read", "incremental_inbox_sync", "local_commercial_filter", "manual_lead_preview"],
      limitations: ["lead_creation_requires_confirmation", "no_automatic_sends"],
      accountName: ms.accountName,
      pendingCandidates: Number(pendingEmailCount?.value ?? 0),
    },
    {
      id: "outlook_calendar",
      status: calendarCapability.status,
      authMethod: "oauth",
      scopes: ["Calendars.ReadWrite"],
      grantedScopes: calendarCapability.grantedScopes,
      lastSync: calendarCapability.lastSync,
      lastError: calendarCapability.lastError,
      revocable: ms.revocable,
      requiredSecrets: ms.requiredSecrets,
      callbackUri: INTEGRATION_PROVIDER_CONFIG.microsoft_graph.redirectPath,
      features: ["calendar_events_read", "calendar_event_create_manual_confirmation"],
      limitations: ["manual_confirmation_required", "write_permission_verified_by_oauth_scope"],
      accountName: ms.accountName,
    },
    {
      id: "google_calendar",
      status: google.status,
      authMethod: "oauth",
      scopes: [...INTEGRATION_PROVIDER_CONFIG.google_calendar.scopes],
      grantedScopes: [],
      lastSync: google.lastSync,
      lastError: google.lastError,
      revocable: google.revocable,
      requiredSecrets: google.requiredSecrets,
      callbackUri: INTEGRATION_PROVIDER_CONFIG.google_calendar.redirectPath,
      features: ["calendar_slot_proposals"],
      limitations: ["manual_confirmation_required"],
      accountName: google.accountName,
    },
    {
      id: "whatsapp",
      status: whatsapp.status,
      authMethod: "oauth",
      scopes: [...INTEGRATION_PROVIDER_CONFIG.whatsapp_cloud.scopes],
      grantedScopes: [],
      lastSync: whatsapp.lastSync,
      lastError: whatsapp.lastError,
      revocable: whatsapp.revocable,
      requiredSecrets: whatsapp.requiredSecrets,
      callbackUri: INTEGRATION_PROVIDER_CONFIG.whatsapp_cloud.redirectPath,
      features: [
        "oauth_authorization",
        ...(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim()
          ? ["inbound_message_lead_preview", "manual_lead_confirmation"] : []),
      ],
      limitations: [
        ...(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ? [] : ["whatsapp_public_webhook_setup_required"]),
        "whatsapp_meta_review_required",
        "no_automatic_sends",
      ],
      accountName: whatsapp.accountName,
    },
    {
      id: "instagram",
      status: instagramMessages.status,
      authMethod: "oauth",
      scopes: [...INTEGRATION_PROVIDER_CONFIG.instagram_graph.scopes],
      grantedScopes: [],
      lastSync: instagramMessages.lastSync ?? (connectedInstagram
        ? instagram?.lastSyncedAt?.toISOString() ?? instagramAccountsForProvider[0]?.lastSyncedAt?.toISOString() ?? null
        : null),
      lastError: instagramMessages.lastError ?? safeProviderError(instagram?.lastError),
      revocable: instagramMessages.revocable || connectedInstagram,
      // The webhook token only gates inbound DMs (listed under limitations); profile OAuth works without it.
      requiredSecrets: [...instagramMessages.requiredSecrets],
      callbackUri: INTEGRATION_PROVIDER_CONFIG.instagram_graph.redirectPath,
      features: [
        "profile_connection",
        ...(instagramReceiverReady ? ["inbound_message_lead_preview", "manual_lead_confirmation"] : []),
      ],
      limitations: [
        "business_creator_account_required",
        ...(!instagramWebhookApproved ? ["instagram_meta_review_required"] : []),
        ...(instagramWebhookMissingSecrets.length ? ["instagram_webhook_configuration_required"] : []),
        "no_automatic_sends",
      ],
      accountName: instagramMessages.accountName ?? instagramAccountsForProvider[0]?.accountName ?? null,
    },
    {
      id: "tiktok",
      status: tiktokBusiness.status,
      authMethod: "oauth",
      scopes: [...INTEGRATION_PROVIDER_CONFIG.tiktok_business.scopes],
      grantedScopes: [],
      lastSync: tiktokBusiness.lastSync ?? tiktok?.lastSyncedAt?.toISOString() ?? null,
      lastError: tiktokBusiness.lastError ?? safeProviderError(tiktok?.lastError),
      revocable: tiktokBusiness.revocable || tiktok?.status === "connected",
      requiredSecrets: tiktokBusiness.requiredSecrets,
      callbackUri: INTEGRATION_PROVIDER_CONFIG.tiktok_business.redirectPath,
      features: ["profile_connection"],
      limitations: [
        "tiktok_message_receiver_not_implemented",
        "business_api_review_required_for_messages",
        "no_automatic_sends",
      ],
      accountName: tiktokBusiness.accountName,
    },
    {
      id: "openstreetmap",
      status: openStreetMapHealth.availability === "unavailable" ? "error" : "available",
      authMethod: "public_api",
      scopes: ["Nominatim geocoding", "Overpass public business data", "ODbL attribution required"],
      grantedScopes: [],
      lastSync: openStreetMapHealth.checkedAt,
      lastError: safeProviderError(openStreetMapHealth.errorCode),
      revocable: false,
      requiredSecrets: [],
      callbackUri: null,
      features: ["public_place_search"],
      limitations: ["public_provider_rate_limits"],
      accountName: null,
    },
    {
      id: "google_places",
      status: isGooglePlacesConfigured() ? "configured" : "not_connected",
      authMethod: "api_key",
      scopes: isGooglePlacesConfigured() ? ["Places API (New) Text Search"] : ["No provider requests are made"],
      grantedScopes: [],
      lastSync: null,
      lastError: null,
      revocable: false,
      requiredSecrets: isGooglePlacesConfigured() ? [] : ["GOOGLE_PLACES_API_KEY"],
      callbackUri: null,
      features: isGooglePlacesConfigured() ? ["public_place_search"] : ["provider_adapter_reserved"],
      limitations: isGooglePlacesConfigured() ? ["billed_per_request", "no_result_caching"] : ["not_requested"],
      accountName: null,
    },
    {
      id: "api_webhook",
      status: "available",
      authMethod: "api_key",
      scopes: ["events:read", "leads:write"],
      grantedScopes: [],
      lastSync: null,
      lastError: null,
      revocable: false,
      requiredSecrets: [],
      callbackUri: null,
      features: ["signed_api", "manual_event_preview"],
      limitations: ["disabled_until_configured"],
      accountName: null,
    },
  ];
  res.json(GetIntegrationHubResponse.parse({ providers }));
});

router.post("/integration-hub/:provider/revoke", async (req, res): Promise<void> => {
  const providerMap: Record<string, AppIntegrationProvider> = {
    email: "microsoft_graph",
    outlook_calendar: "microsoft_graph",
    google_calendar: "google_calendar",
    whatsapp: "whatsapp_cloud",
    instagram: "instagram_graph",
    tiktok: "tiktok_business",
  };
  const providerId = req.params.provider;
  const internalProvider = providerMap[providerId];
  if (!internalProvider) {
    res.status(404).json({ error: "NOT_FOUND" });
    return;
  }
  const uid = userId(req);
  const now = new Date();
  const [connection] = await db.select().from(integrationConnections).where(and(
    eq(integrationConnections.userId, uid),
    eq(integrationConnections.provider, internalProvider),
  )).limit(1);
  let revocationError: string | null = null;
  const accessTokens: string[] = [];
  if (connection?.accessTokenCiphertext) {
    try {
      accessTokens.push(decryptProviderToken(
        connection.accessTokenCiphertext,
        connection.accessTokenIv,
        connection.accessTokenTag,
        internalProvider,
      ));
    } catch {
      revocationError = "INTEGRATION_PROVIDER_REVOCATION_PENDING";
    }
  }
  if (providerId === "instagram") {
    const legacyAccounts = await db.select().from(socialAccounts).where(and(
      eq(socialAccounts.userId, uid),
      eq(socialAccounts.platform, "instagram"),
      isNotNull(socialAccounts.accessTokenCiphertext),
    )).orderBy(desc(socialAccounts.updatedAt));
    for (const legacyAccount of legacyAccounts) {
      try {
        accessTokens.push(decryptInstagramToken(legacyAccount));
      } catch {
        revocationError = "INTEGRATION_PROVIDER_REVOCATION_PENDING";
      }
    }
  }
  for (const token of new Set(accessTokens)) {
    try {
      await revokeIntegrationProviderToken(internalProvider, token);
    } catch {
      revocationError = "INTEGRATION_PROVIDER_REVOCATION_PENDING";
    }
  }
  await db.transaction(async (tx) => {
    await tx.update(integrationConnections).set({
      status: "not_connected",
      externalAccountId: null,
      accountName: null,
      accessTokenCiphertext: null,
      accessTokenIv: null,
      accessTokenTag: null,
      refreshTokenCiphertext: null,
      refreshTokenIv: null,
      refreshTokenTag: null,
      tokenExpiresAt: null,
      connectedAt: null,
      lastError: revocationError,
      updatedAt: now,
    }).where(and(
      eq(integrationConnections.userId, uid),
      eq(integrationConnections.provider, internalProvider),
    ));
    if (internalProvider === "microsoft_graph") {
      await tx.delete(integrationCapabilityStates).where(eq(integrationCapabilityStates.userId, uid));
    }
    await tx.insert(integrationAuditLogs).values({
      id: randomUUID(),
      userId: uid,
      provider: internalProvider,
      action: "disconnect",
      status: revocationError ? "local_revoked_provider_pending" : "success",
      errorCode: revocationError,
      createdAt: now,
    });
    if (providerId === "instagram") {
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
    }
  });
  res.json({
    id: providerId,
    status: "not_connected",
    authMethod: "oauth",
    scopes: [...INTEGRATION_PROVIDER_CONFIG[internalProvider].scopes],
    lastSync: connection?.lastSyncedAt?.toISOString() ?? null,
    lastError: revocationError,
    revocable: false,
    requiredSecrets: integrationConfigMissing(internalProvider),
    callbackUri: INTEGRATION_PROVIDER_CONFIG[internalProvider].redirectPath,
    features: [],
    limitations: revocationError ? ["provider_revocation_pending"] : [],
    accountName: null,
  });
});

export default router;
