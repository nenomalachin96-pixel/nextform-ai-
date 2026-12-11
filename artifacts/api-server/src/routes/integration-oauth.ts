import { microsoftAccessToken } from "../lib/microsoftAccessToken";
import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { Router, type IRouter, type Request, type Response as ExpressResponse } from "express";
import { z } from "zod";
import {
  db,
  integrationAutomationRules,
  integrationAuditLogs,
  integrationCapabilityStates,
  integrationConnections,
  integrationOAuthStates,
  type AppIntegrationProvider,
} from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail } from "../lib/workspace";
import {
  decryptOAuthVerifier,
  decryptProviderToken,
  encryptOAuthVerifier,
  encryptProviderToken,
  exchangeIntegrationCode,
  exchangeWhatsAppEmbeddedSignupCode,
  INTEGRATION_PROVIDER_CONFIG,
  integrationConfigMissing,
  MICROSOFT_CAPABILITY_SCOPES,
  probeIntegrationConnection,
  refreshIntegrationAccessToken,
  startIntegrationAuthorization,
} from "../lib/integrationProviders";
import { verifyMicrosoftCapability, type MicrosoftCapability } from "../lib/microsoftCalendar";
import { hashIntegrationState } from "../lib/integrationSecurity";
import { OutlookEmailSyncError, syncOutlookInboxForUser } from "../lib/outlookEmailSync";

const router: IRouter = Router();
router.use(privateAccess);

const providerMap: Record<string, AppIntegrationProvider> = {
  email: "microsoft_graph",
  outlook_calendar: "microsoft_graph",
  google_calendar: "google_calendar",
  whatsapp: "whatsapp_cloud",
  instagram: "instagram_graph",
  tiktok: "tiktok_business",
};
const OAuthCallbackQuery = z.object({
  provider: z.enum(["email", "outlook_calendar", "google_calendar", "whatsapp", "instagram", "tiktok"]).optional(),
  code: z.string().max(4096).optional(),
  state: z.string().min(32).max(256).optional(),
  error: z.string().max(100).optional(),
});

function safeCode(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && /^[A-Z0-9_]{2,80}$/.test(code)
    ? code : "INTEGRATION_PROVIDER_ERROR";
}

function redirectToConnections(res: ExpressResponse, provider: string, result: string, reason?: string) {
  const query = new URLSearchParams({ integration: provider, status: result });
  if (reason && /^[A-Z0-9_]{2,80}$/.test(reason)) query.set("reason", reason);
  res.redirect(303, `/connections?${query.toString()}`);
}

async function audit(
  uid: string,
  provider: AppIntegrationProvider,
  action: string,
  status: string,
  errorCode: string | null = null,
) {
  await db.insert(integrationAuditLogs).values({
    id: randomUUID(),
    userId: uid,
    provider,
    action,
    status,
    errorCode,
    createdAt: new Date(),
  });
}

async function saveMicrosoftCapability(
  uid: string,
  capability: MicrosoftCapability,
  status: "connected" | "configured" | "not_connected" | "reconnect_required" | "error",
  errorCode: string | null,
  checkedAt: Date = new Date(),
) {
  await db.insert(integrationCapabilityStates).values({
    userId: uid,
    capability,
    status,
    lastError: errorCode,
    lastCheckedAt: checkedAt,
    updatedAt: checkedAt,
  }).onConflictDoUpdate({
    target: [integrationCapabilityStates.userId, integrationCapabilityStates.capability],
    set: { status, lastError: errorCode, lastCheckedAt: checkedAt, updatedAt: checkedAt },
  });
}

async function preserveMicrosoftCapabilityOnAuthFailure(
  uid: string,
  capability: MicrosoftCapability,
  errorCode: string,
) {
  const [[saved], [connection]] = await Promise.all([
    db.select().from(integrationCapabilityStates).where(and(
      eq(integrationCapabilityStates.userId, uid),
      eq(integrationCapabilityStates.capability, capability),
    )).limit(1),
    db.select().from(integrationConnections).where(and(
      eq(integrationConnections.userId, uid),
      eq(integrationConnections.provider, "microsoft_graph"),
    )).limit(1),
  ]);
  const keepWorkingState = Boolean(connection?.accessTokenCiphertext)
    && (saved?.status === "connected" || saved?.status === "reconnect_required");
  await saveMicrosoftCapability(
    uid,
    capability,
    keepWorkingState ? saved!.status : connection?.accessTokenCiphertext ? "error" : "not_connected",
    errorCode,
    new Date(),
  );
  if (!connection?.accessTokenCiphertext) {
    await db.insert(integrationConnections).values({
      userId: uid, provider: "microsoft_graph", status: "error", lastError: errorCode, updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: [integrationConnections.userId, integrationConnections.provider],
      set: { status: "error", lastError: errorCode, updatedAt: new Date() },
    });
  }
}

async function createOAuthAuthorization(uid: string, providerId: string, provider: AppIntegrationProvider) {
  const state = `${randomBytes(32).toString("base64url")}.${providerId}`;
  const requestedScopes = provider === "microsoft_graph"
    ? providerId === "email" ? MICROSOFT_CAPABILITY_SCOPES.email : MICROSOFT_CAPABILITY_SCOPES.outlook_calendar
    : undefined;
  const { authorizationUrl, verifier } = startIntegrationAuthorization(provider, state, requestedScopes);
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const encryptedVerifier = verifier ? encryptOAuthVerifier(verifier, provider) : null;
  await db.insert(integrationOAuthStates).values({
    id: randomUUID(),
    userId: uid,
    provider,
    stateHash: hashIntegrationState(state),
    verifierCiphertext: encryptedVerifier?.ciphertext ?? null,
    verifierIv: encryptedVerifier?.iv ?? null,
    verifierTag: encryptedVerifier?.tag ?? null,
    expiresAt,
  });
  if (provider !== "microsoft_graph") {
    await db.insert(integrationConnections).values({
      userId: uid,
      provider,
      status: "connecting",
      updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: [integrationConnections.userId, integrationConnections.provider],
      set: { status: "connecting", lastError: null, updatedAt: new Date() },
    });
  }
  await audit(uid, provider, "oauth_start", "started");
  return { authorizationUrl, expiresAt };
}

function expectedMicrosoftCallbackForRequest(req: Request) {
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const protocol = forwardedProto || req.protocol;
  const host = forwardedHost || req.get("host");
  return host ? `${protocol}://${host}${INTEGRATION_PROVIDER_CONFIG.microsoft_graph.redirectPath}` : null;
}

router.get("/integration-hub/:provider/oauth/authorize", async (req, res): Promise<void> => {
  const providerId = req.params.provider;
  if (providerId !== "email" && providerId !== "outlook_calendar") {
    res.status(404).json({ error: "INTEGRATION_PROVIDER_NOT_FOUND" });
    return;
  }
  const provider = providerMap[providerId];
  const missing = integrationConfigMissing(provider);
  if (missing.length) {
    redirectToConnections(res, providerId, "error", "INTEGRATION_NOT_CONFIGURED");
    return;
  }
  const configuredCallback = process.env.MS_REDIRECT_URI?.trim();
  const expectedCallback = expectedMicrosoftCallbackForRequest(req);
  if (!configuredCallback || !expectedCallback || configuredCallback !== expectedCallback) {
    redirectToConnections(res, providerId, "error", "MICROSOFT_REDIRECT_URI_MISMATCH");
    return;
  }

  try {
    const { authorizationUrl } = await createOAuthAuthorization(userId(req), providerId, provider);
    // Browser navigation to this endpoint happens at the top level from the
    // Replit Preview frame. Microsoft therefore never loads inside the iframe.
    res.redirect(302, authorizationUrl);
  } catch (caught) {
    redirectToConnections(res, providerId, "error", safeCode(caught));
  }
});

router.post("/integration-hub/:provider/oauth/start", async (req, res): Promise<void> => {
  const providerId = req.params.provider;
  const provider = providerMap[providerId];
  if (!provider) fail(404, "INTEGRATION_PROVIDER_NOT_FOUND");
  const missing = integrationConfigMissing(provider);
  if (missing.length) fail(409, "INTEGRATION_NOT_CONFIGURED");
  const uid = userId(req);
  // Bind the logical UI provider (email vs. calendar) to the one-time state.
  // Microsoft does not return our provider query parameter, so the signed-by-DB
  // state must preserve which entry point started the shared Graph OAuth flow.
  const started = await createOAuthAuthorization(uid, providerId, provider);
  res.json({ authorizationUrl: started.authorizationUrl, expiresAt: started.expiresAt.toISOString() });
});

router.get("/integration-hub/oauth/callback", async (req, res): Promise<void> => {
  const parsed = OAuthCallbackQuery.safeParse(req.query);
  if (!parsed.success) {
    redirectToConnections(res, "unknown", "error");
    return;
  }
  const { provider: requestedProviderId, code, state, error: providerError } = parsed.data;
  const uid = userId(req);
  if (!state) {
    redirectToConnections(res, requestedProviderId ?? "unknown", "error");
    return;
  }
  const [stateRow] = await db.select().from(integrationOAuthStates).where(and(
    eq(integrationOAuthStates.userId, uid),
    eq(integrationOAuthStates.stateHash, hashIntegrationState(state)),
  )).limit(1);
  if (!stateRow || stateRow.expiresAt.getTime() < Date.now()) {
    if (stateRow) await db.delete(integrationOAuthStates).where(and(
      eq(integrationOAuthStates.userId, uid),
      eq(integrationOAuthStates.id, stateRow.id),
    ));
    if (stateRow) await audit(uid, stateRow.provider, "oauth_callback", "rejected", "OAUTH_STATE_INVALID");
    redirectToConnections(res, requestedProviderId ?? "unknown", "error");
    return;
  }
  const provider = stateRow.provider;
  const stateProviderId = state.includes(".") ? state.slice(state.lastIndexOf(".") + 1) : undefined;
  const stateProviderIsValid = stateProviderId && providerMap[stateProviderId] === provider;
  const providerId = (stateProviderIsValid ? stateProviderId : undefined) ?? requestedProviderId ?? (provider === "microsoft_graph" ? "outlook_calendar"
    : provider === "google_calendar" ? "google_calendar"
      : provider === "whatsapp_cloud" ? "whatsapp"
        : provider === "instagram_graph" ? "instagram" : "tiktok");
  if ((stateProviderId && !stateProviderIsValid)
    || (requestedProviderId && providerMap[requestedProviderId] !== provider)
    || (requestedProviderId && stateProviderIsValid && requestedProviderId !== stateProviderId)) {
    await db.delete(integrationOAuthStates).where(and(
      eq(integrationOAuthStates.userId, uid), eq(integrationOAuthStates.id, stateRow.id),
    ));
    await audit(uid, provider, "oauth_callback", "rejected", "OAUTH_STATE_INVALID");
    redirectToConnections(res, providerId, "error");
    return;
  }
  // Consume the state before exchanging the code, so a callback cannot be replayed.
  await db.delete(integrationOAuthStates).where(and(
    eq(integrationOAuthStates.userId, uid),
    eq(integrationOAuthStates.id, stateRow.id),
  ));
  if (providerError || !code) {
    if (provider === "microsoft_graph") {
      const capability: MicrosoftCapability = providerId === "email" ? "email" : "outlook_calendar";
      await preserveMicrosoftCapabilityOnAuthFailure(uid, capability, "OAUTH_AUTHORIZATION_DENIED");
      await audit(uid, provider, "oauth_callback", "failed", "OAUTH_AUTHORIZATION_DENIED");
      redirectToConnections(res, providerId, providerError === "access_denied" ? "cancelled" : "error");
      return;
    }
    await db.insert(integrationConnections).values({
      userId: uid,
      provider,
      status: "error",
      lastError: "OAUTH_AUTHORIZATION_DENIED",
      updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: [integrationConnections.userId, integrationConnections.provider],
      set: { status: "error", lastError: "OAUTH_AUTHORIZATION_DENIED", updatedAt: new Date() },
    });
    await audit(uid, provider, "oauth_callback", "failed", "OAUTH_AUTHORIZATION_DENIED");
    redirectToConnections(res, providerId, providerError === "access_denied" ? "cancelled" : "error");
    return;
  }
  try {
    const verifier = stateRow.verifierCiphertext
      ? decryptOAuthVerifier(stateRow.verifierCiphertext, stateRow.verifierIv, stateRow.verifierTag, provider)
      : null;
    const token = await exchangeIntegrationCode(provider, code, verifier);
    const microsoftCapabilityChecks = provider === "microsoft_graph"
      ? await Promise.all((["email", "outlook_calendar"] as const).map(async (capability) => [
          capability,
          await verifyMicrosoftCapability(token.accessToken, capability, token.grantedScopes),
        ] as const))
      : [];
    const encryptedAccess = encryptProviderToken(token.accessToken, provider);
    const encryptedRefresh = token.refreshToken ? encryptProviderToken(token.refreshToken, provider) : null;
    const now = new Date();
    const [existingConnection] = provider === "microsoft_graph"
      ? await db.select({ externalAccountId: integrationConnections.externalAccountId })
        .from(integrationConnections).where(and(
          eq(integrationConnections.userId, uid),
          eq(integrationConnections.provider, provider),
        )).limit(1)
      : [];
    const mailboxChanged = provider === "microsoft_graph" &&
      !!existingConnection?.externalAccountId && !!token.externalAccountId &&
      existingConnection.externalAccountId !== token.externalAccountId;
    const status = provider === "microsoft_graph" && !microsoftCapabilityChecks.some(([, check]) => check.status === "connected")
        ? "error" : "connected";
    if (provider === "microsoft_graph") {
      for (const [capability, check] of microsoftCapabilityChecks) {
        await saveMicrosoftCapability(uid, capability, check.status, check.errorCode, check.checkedAt);
        await audit(uid, provider, `${capability}_permission_check`, check.status, check.errorCode);
      }
    }
    await db.insert(integrationConnections).values({
      userId: uid,
      provider,
      status,
      externalAccountId: token.externalAccountId,
      accountName: token.accountName,
      scopes: provider === "microsoft_graph" || provider === "instagram_graph"
        ? token.grantedScopes : [...INTEGRATION_PROVIDER_CONFIG[provider].scopes],
      accessTokenCiphertext: encryptedAccess.ciphertext,
      accessTokenIv: encryptedAccess.iv,
      accessTokenTag: encryptedAccess.tag,
      refreshTokenCiphertext: encryptedRefresh?.ciphertext ?? null,
      refreshTokenIv: encryptedRefresh?.iv ?? null,
      refreshTokenTag: encryptedRefresh?.tag ?? null,
      tokenExpiresAt: token.expiresAt,
      connectedAt: now,
      lastSyncedAt: now,
      lastError: null,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [integrationConnections.userId, integrationConnections.provider],
      set: {
        status,
        externalAccountId: token.externalAccountId,
        accountName: token.accountName,
        scopes: provider === "microsoft_graph" || provider === "instagram_graph"
          ? token.grantedScopes : [...INTEGRATION_PROVIDER_CONFIG[provider].scopes],
        accessTokenCiphertext: encryptedAccess.ciphertext,
        accessTokenIv: encryptedAccess.iv,
        accessTokenTag: encryptedAccess.tag,
        refreshTokenCiphertext: encryptedRefresh?.ciphertext ?? null,
        refreshTokenIv: encryptedRefresh?.iv ?? null,
        refreshTokenTag: encryptedRefresh?.tag ?? null,
        tokenExpiresAt: token.expiresAt,
        connectedAt: now,
        lastSyncedAt: now,
        lastError: null,
        emailSyncFailureCount: 0,
        emailSyncRetryAfterAt: null,
        ...(mailboxChanged ? {
          lastEmailSyncAt: null,
          lastEmailManualSyncAt: null,
          emailSyncBaselineAt: null,
          emailDeltaCursorCiphertext: null,
          emailDeltaCursorIv: null,
          emailDeltaCursorTag: null,
        } : {}),
        updatedAt: now,
      },
    });
    await audit(uid, provider, "oauth_callback", status);
    const requestedCapabilityCheck = provider === "microsoft_graph"
      ? microsoftCapabilityChecks.find(([capability]) => capability === (providerId === "email" ? "email" : "outlook_calendar"))?.[1]
      : undefined;
    redirectToConnections(
      res,
      providerId,
      requestedCapabilityCheck
        ? requestedCapabilityCheck.status === "connected" ? "connected" : "error"
        : status,
      requestedCapabilityCheck?.errorCode ?? undefined,
    );
  } catch (caught) {
    const errorCode = safeCode(caught);
    if (provider === "microsoft_graph") {
      await preserveMicrosoftCapabilityOnAuthFailure(
        uid,
        providerId === "email" ? "email" : "outlook_calendar",
        errorCode,
      );
      await audit(uid, provider, "oauth_callback", "failed", errorCode);
      redirectToConnections(res, providerId, "error");
      return;
    }
    await db.insert(integrationConnections).values({
      userId: uid,
      provider,
      status: "error",
      lastError: errorCode,
      updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: [integrationConnections.userId, integrationConnections.provider],
      set: { status: "error", lastError: errorCode, updatedAt: new Date() },
    });
    await audit(uid, provider, "oauth_callback", "failed", errorCode);
    redirectToConnections(res, providerId, "error");
  }
});

router.get("/integration-hub/whatsapp/embedded-signup", (_req, res): void => {
  const appId = process.env.META_APP_ID?.trim();
  const configId = process.env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID?.trim();
  res.json(appId && configId && process.env.META_APP_SECRET?.trim()
    ? { available: true, appId, configId, graphVersion: "v23.0" }
    : { available: false, missing: [
      ...(appId ? [] : ["META_APP_ID"]),
      ...(process.env.META_APP_SECRET?.trim() ? [] : ["META_APP_SECRET"]),
      ...(configId ? [] : ["WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID"]),
    ] });
});

const EmbeddedSignupBody = z.object({
  code: z.string().min(10).max(4096),
  wabaId: z.string().regex(/^\d{5,30}$/).optional(),
  phoneNumberId: z.string().regex(/^\d{5,30}$/).optional(),
}).strict();

router.post("/integration-hub/whatsapp/embedded-signup", async (req, res): Promise<void> => {
  const parsed = EmbeddedSignupBody.safeParse(req.body);
  if (!parsed.success) fail(400, "VALIDATION_FAILED");
  const uid = userId(req);
  const provider = "whatsapp_cloud" as const;
  try {
    const token = await exchangeWhatsAppEmbeddedSignupCode(parsed.data.code, parsed.data.wabaId ?? null);
    const encryptedAccess = encryptProviderToken(token.accessToken, provider);
    const now = new Date();
    const values = {
      status: "connected",
      externalAccountId: token.externalAccountId,
      accountName: token.accountName,
      scopes: token.grantedScopes,
      accessTokenCiphertext: encryptedAccess.ciphertext,
      accessTokenIv: encryptedAccess.iv,
      accessTokenTag: encryptedAccess.tag,
      refreshTokenCiphertext: null,
      refreshTokenIv: null,
      refreshTokenTag: null,
      tokenExpiresAt: token.expiresAt,
      connectedAt: now,
      lastSyncedAt: now,
      lastError: null,
      updatedAt: now,
    };
    await db.insert(integrationConnections).values({ userId: uid, provider, ...values })
      .onConflictDoUpdate({ target: [integrationConnections.userId, integrationConnections.provider], set: values });
    await audit(uid, provider, "embedded_signup", "connected");
    res.json({ status: "connected", accountName: token.accountName });
  } catch (caught) {
    const errorCode = safeCode(caught);
    await audit(uid, provider, "embedded_signup", "failed", errorCode);
    res.status(502).json({ error: errorCode });
  }
});

router.post("/integration-hub/:provider/test", async (req, res): Promise<void> => {
  const providerId = req.params.provider;
  const provider = providerMap[providerId];
  if (!provider) fail(404, "INTEGRATION_PROVIDER_NOT_FOUND");
  const uid = userId(req);
  const [connection] = await db.select().from(integrationConnections).where(and(
    eq(integrationConnections.userId, uid),
    eq(integrationConnections.provider, provider),
  )).limit(1);
  if (!connection?.accessTokenCiphertext) fail(409, "INTEGRATION_NOT_CONNECTED");
  let accessToken: string;
  try {
    accessToken = provider === "microsoft_graph" ? await microsoftAccessToken(uid)
      : decryptProviderToken(connection.accessTokenCiphertext, connection.accessTokenIv, connection.accessTokenTag, provider);
    if (provider !== "microsoft_graph" && connection.tokenExpiresAt && connection.tokenExpiresAt.getTime() <= Date.now()) {
      if (!connection.refreshTokenCiphertext) fail(409, "INTEGRATION_TOKEN_EXPIRED");
      const refreshToken = decryptProviderToken(
        connection.refreshTokenCiphertext,
        connection.refreshTokenIv,
        connection.refreshTokenTag,
        provider,
      );
      const refreshed = await refreshIntegrationAccessToken(provider, refreshToken);
      const encrypted = encryptProviderToken(refreshed.accessToken, provider);
      const encryptedRefresh = refreshed.refreshToken ? encryptProviderToken(refreshed.refreshToken, provider) : null;
      await db.update(integrationConnections).set({
        accessTokenCiphertext: encrypted.ciphertext,
        accessTokenIv: encrypted.iv,
        accessTokenTag: encrypted.tag,
        ...(encryptedRefresh ? {
          refreshTokenCiphertext: encryptedRefresh.ciphertext,
          refreshTokenIv: encryptedRefresh.iv,
          refreshTokenTag: encryptedRefresh.tag,
        } : {}),
        tokenExpiresAt: refreshed.expiresAt,
        updatedAt: new Date(),
      }).where(and(eq(integrationConnections.userId, uid), eq(integrationConnections.provider, provider)));
      accessToken = refreshed.accessToken;
    }
    const profile = await probeIntegrationConnection(provider, accessToken);
    const testedAt = new Date();
    if (provider === "microsoft_graph") {
      const capability: MicrosoftCapability = providerId === "email" ? "email" : "outlook_calendar";
      const check = await verifyMicrosoftCapability(accessToken, capability, connection.scopes ?? []);
      await saveMicrosoftCapability(uid, capability, check.status, check.errorCode, testedAt);
      await db.update(integrationConnections).set({
        externalAccountId: profile.externalAccountId,
        accountName: profile.accountName,
        lastSyncedAt: testedAt,
        updatedAt: testedAt,
      }).where(and(eq(integrationConnections.userId, uid), eq(integrationConnections.provider, provider)));
      await audit(uid, provider, `${capability}_permission_check`, check.status, check.errorCode);
      res.json({
        provider: providerId,
        status: check.status === "connected" ? "connected" : "error",
        testedAt: testedAt.toISOString(),
        accountName: profile.accountName,
        errorCode: check.errorCode,
      });
      return;
    }
    await db.update(integrationConnections).set({
      status: "connected",
      externalAccountId: profile.externalAccountId,
      accountName: profile.accountName,
      lastSyncedAt: testedAt,
      lastError: null,
      updatedAt: testedAt,
    }).where(and(eq(integrationConnections.userId, uid), eq(integrationConnections.provider, provider)));
    await audit(uid, provider, "connection_test", "success");
    res.json({
      provider: providerId,
      status: "connected",
      testedAt: testedAt.toISOString(),
      accountName: profile.accountName,
      errorCode: null,
    });
  } catch (caught) {
    const errorCode = safeCode(caught);
    const testedAt = new Date();
    if (provider === "microsoft_graph") {
      const capability: MicrosoftCapability = providerId === "email" ? "email" : "outlook_calendar";
      const status = errorCode === "OUTLOOK_PERMISSION_REQUIRED"
        || errorCode === "OUTLOOK_CALENDAR_PERMISSION_REQUIRED"
        || errorCode === "INTEGRATION_TOKEN_EXPIRED"
        || errorCode === "OUTLOOK_TOKEN_REJECTED" ? "reconnect_required" : "error";
      await saveMicrosoftCapability(uid, capability, status, errorCode, testedAt);
      await audit(uid, provider, `${capability}_permission_check`, "failed", errorCode);
      res.json({
        provider: providerId,
        status: "error",
        testedAt: testedAt.toISOString(),
        accountName: connection.accountName,
        errorCode,
      });
      return;
    }
    await db.update(integrationConnections).set({
      status: "error",
      lastError: errorCode,
      updatedAt: testedAt,
    }).where(and(eq(integrationConnections.userId, uid), eq(integrationConnections.provider, provider)));
    await audit(uid, provider, "connection_test", "failed", errorCode);
    res.json({
      provider: providerId,
      status: "error",
      testedAt: testedAt.toISOString(),
      accountName: connection.accountName,
      errorCode,
    });
  }
});

router.post("/integration-hub/email/sync", async (req, res): Promise<void> => {
  const uid = userId(req);
  try {
    const result = await syncOutlookInboxForUser(uid, "manual");
    res.json(result);
  } catch (caught) {
    const code = caught instanceof OutlookEmailSyncError ? caught.code : safeCode(caught);
    const status = caught instanceof OutlookEmailSyncError ? caught.status : 502;
    res.status(status).json({ error: code });
  }
});

router.get("/integration-hub/audit", async (req, res): Promise<void> => {
  const rows = await db.select().from(integrationAuditLogs)
    .where(eq(integrationAuditLogs.userId, userId(req)))
    .orderBy(desc(integrationAuditLogs.createdAt))
    .limit(100);
  res.json(rows.map((row) => ({
    id: row.id,
    provider: row.provider,
    action: row.action,
    status: row.status,
    errorCode: row.errorCode,
    createdAt: row.createdAt.toISOString(),
  })));
});

export default router;
