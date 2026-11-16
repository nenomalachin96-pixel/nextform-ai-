import { randomUUID } from "node:crypto";
import { and, count, eq, isNull, lt, or } from "drizzle-orm";
import {
  db,
  integrationAuditLogs,
  integrationAutomationRuns,
  integrationCapabilityStates,
  integrationConnections,
} from "@workspace/db";
import { logger } from "./logger";
import {
  decryptProviderToken,
  encryptProviderToken,
  refreshIntegrationAccessToken,
} from "./integrationProviders";
import { decryptIntegrationValue, encryptIntegrationValue } from "./integrationSecurity";

const GRAPH_ROOT = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta";
const SYNC_INTERVAL_MS = 5 * 60_000;
const MANUAL_COOLDOWN_MS = 60_000;
const LEASE_MS = 4 * 60_000;
const PAGE_SIZE = 50;
const MAX_PAGES_PER_RUN = 3;
const MAX_ATTEMPTS = 3;
const CURSOR_RECOVERY_DELAY_MS = 1_000;
const BASE_FAILURE_BACKOFF_MS = 30_000;
const MAX_FAILURE_BACKOFF_MS = 5 * 60_000;
const INITIAL_LOOKBACK_MS = 30 * 24 * 60 * 60_000;
const CURSOR_PURPOSE = (userId: string, accountId: string | null) =>
  `outlook-email-delta:${userId}:${accountId ?? "microsoft-account"}`;

type SyncMode = "manual" | "scheduled";
type GraphMessage = {
  id?: unknown;
  subject?: unknown;
  from?: unknown;
  bodyPreview?: unknown;
  receivedDateTime?: unknown;
  categories?: unknown;
  inferenceClassification?: unknown;
  isDraft?: unknown;
  "@removed"?: unknown;
};

export type OutlookEmailSyncResult = {
  scanned: number;
  previewsCreated: number;
  candidatesCreated: number;
  duplicates: number;
  excluded: number;
  pendingCandidates: number;
  pagesProcessed: number;
  hasMore: boolean;
  cursorRecovery: "none" | "graph_expired" | "graph_invalid" | "local_corrupt";
  syncedAt: string;
};

export class OutlookEmailSyncError extends Error {
  readonly code: string;
  readonly status: number;
  readonly recoverySourceCode?: string;
  readonly recoveryDiagnostic?: string;

  constructor(code: string, status = 502, recoverySourceCode?: string, recoveryDiagnostic?: string) {
    super(code);
    this.name = "OutlookEmailSyncError";
    this.code = code;
    this.status = status;
    this.recoverySourceCode = recoverySourceCode;
    this.recoveryDiagnostic = recoveryDiagnostic;
  }
}

export function outlookSyncBackoffMs(failureCount: number): number {
  const attempt = Math.max(1, Math.min(5, Math.floor(failureCount)));
  return Math.min(BASE_FAILURE_BACKOFF_MS * 2 ** (attempt - 1), MAX_FAILURE_BACKOFF_MS);
}

export function classifyOutlookMessage(message: {
  sender: string;
  subject: string;
  bodyPreview: string;
  categories?: unknown;
  inferenceClassification?: unknown;
  isDraft?: unknown;
}): { candidate: boolean; reason: string | null } {
  if (message.isDraft === true) return { candidate: false, reason: null };
  const categories = Array.isArray(message.categories)
    ? message.categories.filter((value): value is string => typeof value === "string").join(" ")
    : "";
  const subject = normalizeText(message.subject);
  const body = normalizeText(message.bodyPreview);
  const sender = normalizeText(message.sender);
  const combined = `${subject} ${body}`;
  const spamSignals = [
    "newsletter", "unsubscribe", "unsuscrib", "boletin", "promocion", "promociones",
    "oferta especial", "marketing campaign", "view in browser", "ver en el navegador",
  ];
  const categorySignals = `${normalizeText(categories)} ${normalizeText(String(message.inferenceClassification ?? ""))}`;
  const explicitSpam = /\b(junk|spam|marketing|newsletter)\b/.test(categorySignals) ||
    spamSignals.some((term) => combined.includes(term)) ||
    /\b(no-?reply|mailer-daemon)\b/.test(sender);
  if (explicitSpam) return { candidate: false, reason: null };

  const requestSignals = [
    "richiesta di preventivo", "richiesta preventivo", "preventivo", "mi interessa",
    "vorrei informazioni", "informazioni su", "prezzo di", "costo di", "richiesta demo",
    "prenotare un appuntamento", "richiedo una consulenza", "me interesa", "me gustaria",
    "quisiera informacion", "solicito presupuesto", "presupuesto", "cotizacion",
    "precio de", "solicitud de informacion", "solicitud de presupuesto", "consulta comercial",
    "request a quote", "quote for", "pricing for", "interested in", "looking for",
    "book an appointment", "request a consultation",
  ];
  const match = requestSignals.find((signal) => combined.includes(signal));
  if (!match || normalizeText(String(message.inferenceClassification ?? "")) === "other") {
    return { candidate: false, reason: null };
  }
  return { candidate: true, reason: "commercial_request" };
}

function normalizeText(value: string): string {
  return value.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase().replace(/\s+/g, " ").trim();
}

function graphUrl(value: string, source: "local" | "graph" = "graph"): URL {
  const errorCode = source === "local" ? "OUTLOOK_LOCAL_CURSOR_CORRUPT" : "OUTLOOK_GRAPH_DELTA_LINK_INVALID";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new OutlookEmailSyncError(errorCode, 502, undefined, "malformed_url");
  }
  if (url.protocol !== "https:" || url.hostname !== "graph.microsoft.com") {
    throw new OutlookEmailSyncError(errorCode, 502, undefined, "untrusted_origin");
  }
  const inboxPath = url.pathname === "/v1.0/me/mailFolders/inbox/messages/delta";
  const canonicalFolderPath = /^\/v1\.0\/me\/mailFolders\('(inbox|[A-Za-z0-9+_=~-]{1,512})'\)\/messages\/delta$/.test(url.pathname);
  if (!inboxPath && !canonicalFolderPath) {
    throw new OutlookEmailSyncError(errorCode, 502, undefined, "unexpected_resource_path");
  }
  return url;
}

function retryDelay(response: Response | null, attempt: number): number {
  const retryAfter = response?.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const dateDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(dateDelay) && dateDelay > 0) return Math.min(dateDelay, 2_000);
  }
  return Math.min(500 * 2 ** attempt, 2_000);
}

export async function fetchOutlookGraphPage(
  url: string,
  accessToken: string,
  fetcher: typeof fetch = fetch,
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Record<string, unknown>> {
  const target = graphUrl(url);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    let response: Response | null = null;
    try {
      response = await fetcher(target, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Prefer: 'IdType="ImmutableId"',
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (response.ok) {
        const body: unknown = await response.json();
        if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
        throw new OutlookEmailSyncError("OUTLOOK_INVALID_RESPONSE", 502);
      }
      if (response.status === 401) throw new OutlookEmailSyncError("OUTLOOK_TOKEN_REJECTED", 409);
      if (response.status === 403) throw new OutlookEmailSyncError("OUTLOOK_PERMISSION_REQUIRED", 409);
      if (response.status === 410) throw new OutlookEmailSyncError("OUTLOOK_GRAPH_DELTA_LINK_EXPIRED", 409);
      if (response.status === 429 && attempt === MAX_ATTEMPTS - 1) {
        throw new OutlookEmailSyncError("OUTLOOK_SYNC_RATE_LIMIT", 429);
      }
      if (response.status !== 429 && response.status < 500) {
        throw new OutlookEmailSyncError("OUTLOOK_PROVIDER_ERROR", 502);
      }
    } catch (error) {
      if (error instanceof OutlookEmailSyncError) {
        if (error.code !== "OUTLOOK_PROVIDER_ERROR" || attempt === MAX_ATTEMPTS - 1) throw error;
      } else if (attempt === MAX_ATTEMPTS - 1) {
        throw new OutlookEmailSyncError("OUTLOOK_PROVIDER_ERROR", 502);
      }
    }
    if (attempt < MAX_ATTEMPTS - 1) await delay(retryDelay(response, attempt));
  }
  throw new OutlookEmailSyncError("OUTLOOK_PROVIDER_ERROR", 502);
}

async function saveEmailCapability(
  userId: string,
  status: "connected" | "reconnect_required" | "error",
  errorCode: string | null,
  at = new Date(),
  errorContext: string | null = null,
) {
  await db.insert(integrationCapabilityStates).values({
    userId,
    capability: "email",
    status,
    lastError: errorCode,
    lastErrorContext: errorContext,
    lastErrorAt: errorCode ? at : null,
    lastCheckedAt: at,
    updatedAt: at,
  }).onConflictDoUpdate({
    target: [integrationCapabilityStates.userId, integrationCapabilityStates.capability],
    set: {
      status,
      ...(errorCode ? {
        lastError: errorCode,
        lastErrorContext: errorContext,
        lastErrorAt: at,
      } : {}),
      lastCheckedAt: at,
      updatedAt: at,
    },
  });
}

async function saveAudit(userId: string, status: "success" | "failed", errorCode: string | null, at = new Date()) {
  await db.insert(integrationAuditLogs).values({
    id: randomUUID(),
    userId,
    provider: "microsoft_graph",
    action: "email_incremental_sync",
    status,
    errorCode,
    createdAt: at,
  });
}

async function getAccessToken(userId: string, connection: typeof integrationConnections.$inferSelect) {
  if (!connection.accessTokenCiphertext) throw new OutlookEmailSyncError("INTEGRATION_NOT_CONNECTED", 409);
  if (!(connection.scopes ?? []).includes("Mail.Read")) {
    throw new OutlookEmailSyncError("OUTLOOK_PERMISSION_REQUIRED", 409);
  }
  let accessToken = decryptProviderToken(
    connection.accessTokenCiphertext,
    connection.accessTokenIv,
    connection.accessTokenTag,
    "microsoft_graph",
  );
  if (connection.tokenExpiresAt && connection.tokenExpiresAt.getTime() <= Date.now()) {
    if (!connection.refreshTokenCiphertext) throw new OutlookEmailSyncError("INTEGRATION_TOKEN_EXPIRED", 409);
    const refreshToken = decryptProviderToken(
      connection.refreshTokenCiphertext,
      connection.refreshTokenIv,
      connection.refreshTokenTag,
      "microsoft_graph",
    );
    let refreshed: Awaited<ReturnType<typeof refreshIntegrationAccessToken>>;
    try {
      refreshed = await refreshIntegrationAccessToken("microsoft_graph", refreshToken);
    } catch {
      throw new OutlookEmailSyncError("INTEGRATION_TOKEN_EXPIRED", 409);
    }
    const encrypted = encryptProviderToken(refreshed.accessToken, "microsoft_graph");
    const encryptedRefresh = refreshed.refreshToken ? encryptProviderToken(refreshed.refreshToken, "microsoft_graph") : null;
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
    }).where(and(eq(integrationConnections.userId, userId), eq(integrationConnections.provider, "microsoft_graph")));
    accessToken = refreshed.accessToken;
  }
  return accessToken;
}

function mailboxMessage(message: GraphMessage) {
  const from = message.from && typeof message.from === "object"
    ? (message.from as Record<string, unknown>).emailAddress : undefined;
  const sender = from && typeof from === "object" ? from as Record<string, unknown> : {};
  return {
    senderName: typeof sender.name === "string" ? sender.name.slice(0, 160) : "",
    senderEmail: typeof sender.address === "string" ? sender.address.slice(0, 254) : "",
    subject: typeof message.subject === "string" ? message.subject.slice(0, 300) : "",
    bodyPreview: typeof message.bodyPreview === "string" ? message.bodyPreview.slice(0, 7000) : "",
    receivedAt: typeof message.receivedDateTime === "string" && !Number.isNaN(Date.parse(message.receivedDateTime))
      ? new Date(message.receivedDateTime) : new Date(),
  };
}

async function persistPageCursor(
  userId: string,
  accountId: string | null,
  cursor: string | null,
  leaseId: string,
) {
  const encrypted = cursor ? encryptIntegrationValue(cursor, CURSOR_PURPOSE(userId, accountId)) : null;
  await db.update(integrationConnections).set({
    emailDeltaCursorCiphertext: encrypted?.ciphertext ?? null,
    emailDeltaCursorIv: encrypted?.iv ?? null,
    emailDeltaCursorTag: encrypted?.tag ?? null,
    updatedAt: new Date(),
  }).where(and(
    eq(integrationConnections.userId, userId),
    eq(integrationConnections.provider, "microsoft_graph"),
    eq(integrationConnections.emailSyncLeaseId, leaseId),
  ));
}

function initialDeltaUrl(): string {
  const url = new URL(GRAPH_ROOT);
  url.searchParams.set("$select", "id,subject,from,bodyPreview,receivedDateTime,categories,inferenceClassification,isDraft");
  url.searchParams.set("$top", String(PAGE_SIZE));
  return url.toString();
}

export async function syncOutlookInboxForUser(userId: string, mode: SyncMode): Promise<OutlookEmailSyncResult> {
  const [current] = await db.select().from(integrationConnections).where(and(
    eq(integrationConnections.userId, userId),
    eq(integrationConnections.provider, "microsoft_graph"),
    eq(integrationConnections.status, "connected"),
  )).limit(1);
  if (!current?.accessTokenCiphertext) throw new OutlookEmailSyncError("INTEGRATION_NOT_CONNECTED", 409);
  if (!(current.scopes ?? []).includes("Mail.Read")) throw new OutlookEmailSyncError("OUTLOOK_PERMISSION_REQUIRED", 409);
  const now = new Date();
  if (current.emailSyncRetryAfterAt && current.emailSyncRetryAfterAt > now) {
    throw new OutlookEmailSyncError("OUTLOOK_SYNC_BACKOFF", 429);
  }
  if (mode === "manual" && current.lastEmailManualSyncAt &&
    Date.now() - current.lastEmailManualSyncAt.getTime() < MANUAL_COOLDOWN_MS) {
    throw new OutlookEmailSyncError("OUTLOOK_SYNC_RATE_LIMIT", 429);
  }

  const leaseId = randomUUID();
  const baselineAt = current.emailSyncBaselineAt ?? new Date(now.getTime() - INITIAL_LOOKBACK_MS);
  const [connection] = await db.update(integrationConnections).set({
    emailSyncLeaseId: leaseId,
    emailSyncLeaseUntil: new Date(now.getTime() + LEASE_MS),
    emailSyncBaselineAt: baselineAt,
    updatedAt: now,
  }).where(and(
    eq(integrationConnections.userId, userId),
    eq(integrationConnections.provider, "microsoft_graph"),
    or(isNull(integrationConnections.emailSyncLeaseUntil), lt(integrationConnections.emailSyncLeaseUntil, now))!,
  )).returning();
  if (!connection) throw new OutlookEmailSyncError("OUTLOOK_SYNC_IN_PROGRESS", 409);

  let scanned = 0;
  let previewsCreated = 0;
  let duplicates = 0;
  let excluded = 0;
  let pagesProcessed = 0;
  let hasMore = false;
  let cursor = initialDeltaUrl();
  let cursorRecoveryUsed = false;
  let cursorRecoverySourceCode: string | null = null;
  let cursorRecoveryDiagnostic: string | undefined;

  const resetCursorAndRestart = async (sourceCode: string, diagnostic?: string): Promise<void> => {
    if (cursorRecoveryUsed) {
      throw new OutlookEmailSyncError(
        "OUTLOOK_DELTA_RECOVERY_FAILED",
        502,
        cursorRecoverySourceCode ?? sourceCode,
        cursorRecoveryDiagnostic ?? diagnostic,
      );
    }
    cursorRecoveryUsed = true;
    cursorRecoverySourceCode = sourceCode;
    cursorRecoveryDiagnostic = diagnostic;
    await saveAudit(userId, "failed", sourceCode);
    await persistPageCursor(userId, connection.externalAccountId, null, leaseId);
    await new Promise<void>((resolve) => setTimeout(resolve, CURSOR_RECOVERY_DELAY_MS));
    cursor = initialDeltaUrl();
    hasMore = false;
  };

  try {
    if (connection.emailDeltaCursorCiphertext) {
      try {
        cursor = decryptIntegrationValue(
          connection.emailDeltaCursorCiphertext,
          connection.emailDeltaCursorIv,
          connection.emailDeltaCursorTag,
          CURSOR_PURPOSE(userId, connection.externalAccountId),
        );
        graphUrl(cursor, "local");
      } catch (caught) {
        const diagnostic = caught instanceof OutlookEmailSyncError
          ? caught.recoveryDiagnostic ?? "local_cursor_unreadable"
          : "local_cursor_decrypt_failed";
        await resetCursorAndRestart("OUTLOOK_LOCAL_CURSOR_CORRUPT", diagnostic);
      }
    }
    const token = await getAccessToken(userId, connection);
    while (pagesProcessed < MAX_PAGES_PER_RUN) {
      let page: Record<string, unknown>;
      try {
        page = await fetchOutlookGraphPage(cursor, token);
      } catch (caught) {
        const pageError = caught instanceof OutlookEmailSyncError
          ? caught : new OutlookEmailSyncError("OUTLOOK_PROVIDER_ERROR", 502);
        if (
          pageError.code === "OUTLOOK_GRAPH_DELTA_LINK_EXPIRED" ||
          pageError.code === "OUTLOOK_GRAPH_DELTA_LINK_INVALID" ||
          pageError.code === "OUTLOOK_LOCAL_CURSOR_CORRUPT"
        ) {
          await resetCursorAndRestart(pageError.code, pageError.recoveryDiagnostic);
          continue;
        }
        if (
          cursorRecoveryUsed &&
          pageError.code !== "OUTLOOK_TOKEN_REJECTED" &&
          pageError.code !== "OUTLOOK_PERMISSION_REQUIRED" &&
          pageError.code !== "INTEGRATION_TOKEN_EXPIRED" &&
          pageError.code !== "OUTLOOK_SYNC_RATE_LIMIT"
        ) {
          throw new OutlookEmailSyncError(
            "OUTLOOK_DELTA_RECOVERY_FAILED",
            pageError.status,
            cursorRecoverySourceCode ?? undefined,
            cursorRecoveryDiagnostic,
          );
        }
        throw pageError;
      }
      const values = Array.isArray(page.value) ? page.value as GraphMessage[] : [];
      const syncedAt = new Date();
      for (const message of values) {
        scanned += 1;
        if (!message || typeof message.id !== "string" || !message.id || message["@removed"]) {
          excluded += 1;
          continue;
        }
        const fields = mailboxMessage(message);
        const classification = classifyOutlookMessage({
          sender: fields.senderEmail,
          subject: fields.subject,
          bodyPreview: fields.bodyPreview,
          categories: message.categories,
          inferenceClassification: message.inferenceClassification,
          isDraft: message.isDraft,
        });
        if (!fields.senderEmail || !fields.bodyPreview && !fields.subject ||
          fields.receivedAt < baselineAt || !classification.candidate) {
          excluded += 1;
          continue;
        }
        const originalMessage = [fields.subject, fields.bodyPreview].filter(Boolean).join("\n").slice(0, 8000);
        const payload = {
          name: fields.senderName || fields.senderEmail,
          email: fields.senderEmail,
          subject: fields.subject,
          originalMessage,
          receivedAt: fields.receivedAt.toISOString(),
          classification: {
            method: "local_rules",
            reason: classification.reason,
          },
        };
        const encryptedPayload = encryptIntegrationValue(
          JSON.stringify(payload),
          `automation-payload:${userId}:email:email_request_to_lead`,
        );
        const inserted = await db.insert(integrationAutomationRuns).values({
          id: randomUUID(),
          userId,
          externalAccountId: connection.externalAccountId,
          ruleKey: "email_request_to_lead",
          provider: "email",
          externalEventId: message.id,
          eventType: "email.received",
          status: "awaiting_confirmation",
          preview: {},
          payloadCiphertext: encryptedPayload.ciphertext,
          payloadIv: encryptedPayload.iv,
          payloadTag: encryptedPayload.tag,
          receivedAt: fields.receivedAt,
          updatedAt: syncedAt,
        }).onConflictDoNothing().returning({ id: integrationAutomationRuns.id });
        if (inserted.length) previewsCreated += 1;
        else duplicates += 1;
      }

      const nextLink = typeof page["@odata.nextLink"] === "string" ? page["@odata.nextLink"] : null;
      const deltaLink = typeof page["@odata.deltaLink"] === "string" ? page["@odata.deltaLink"] : null;
      try {
        if (nextLink) {
          cursor = graphUrl(nextLink, "graph").toString();
          hasMore = true;
        } else if (deltaLink) {
          cursor = graphUrl(deltaLink, "graph").toString();
          hasMore = false;
        } else {
          throw new OutlookEmailSyncError("OUTLOOK_GRAPH_DELTA_LINK_INVALID", 502, undefined, "missing_delta_link");
        }
      } catch (caught) {
        const linkError = caught instanceof OutlookEmailSyncError
          ? caught : new OutlookEmailSyncError("OUTLOOK_GRAPH_DELTA_LINK_INVALID", 502, undefined, "unrecognized_link_error");
        if (
          linkError.code === "OUTLOOK_GRAPH_DELTA_LINK_INVALID" ||
          linkError.code === "OUTLOOK_GRAPH_DELTA_LINK_EXPIRED" ||
          linkError.code === "OUTLOOK_LOCAL_CURSOR_CORRUPT"
        ) {
          await resetCursorAndRestart(linkError.code, linkError.recoveryDiagnostic);
          continue;
        }
        throw linkError;
      }
      await persistPageCursor(userId, connection.externalAccountId, cursor, leaseId);
      pagesProcessed += 1;
      if (!nextLink) break;
    }

    const completedAt = new Date();
    const [pending] = await db.select({ value: count() }).from(integrationAutomationRuns).where(and(
      eq(integrationAutomationRuns.userId, userId),
      eq(integrationAutomationRuns.provider, "email"),
      eq(integrationAutomationRuns.ruleKey, "email_request_to_lead"),
      eq(integrationAutomationRuns.status, "awaiting_confirmation"),
    ));
    await db.update(integrationConnections).set({
      status: "connected",
      lastSyncedAt: completedAt,
      lastEmailSyncAt: completedAt,
      ...(mode === "manual" ? { lastEmailManualSyncAt: completedAt } : {}),
      emailSyncFailureCount: 0,
      emailSyncRetryAfterAt: null,
      updatedAt: completedAt,
    }).where(and(eq(integrationConnections.userId, userId), eq(integrationConnections.provider, "microsoft_graph")));
    await saveEmailCapability(userId, "connected", null, completedAt);
    await saveAudit(
      userId,
      "success",
      cursorRecoverySourceCode ? "OUTLOOK_CURSOR_RECOVERED" : null,
      completedAt,
    );
    return {
      scanned,
      previewsCreated,
      candidatesCreated: previewsCreated,
      duplicates,
      excluded,
      pendingCandidates: Number(pending?.value ?? 0),
      pagesProcessed,
      hasMore,
      cursorRecovery: cursorRecoverySourceCode === "OUTLOOK_GRAPH_DELTA_LINK_EXPIRED" ? "graph_expired"
        : cursorRecoverySourceCode === "OUTLOOK_GRAPH_DELTA_LINK_INVALID" ? "graph_invalid"
          : cursorRecoverySourceCode === "OUTLOOK_LOCAL_CURSOR_CORRUPT" ? "local_corrupt" : "none",
      syncedAt: completedAt.toISOString(),
    };
  } catch (caught) {
    let error = caught instanceof OutlookEmailSyncError
      ? caught
      : new OutlookEmailSyncError("OUTLOOK_PROVIDER_ERROR", 502);
    if (
      error.code === "OUTLOOK_GRAPH_DELTA_LINK_EXPIRED" ||
      error.code === "OUTLOOK_GRAPH_DELTA_LINK_INVALID" ||
      error.code === "OUTLOOK_LOCAL_CURSOR_CORRUPT"
    ) {
      await persistPageCursor(userId, connection.externalAccountId, null, leaseId);
      error = new OutlookEmailSyncError(
        "OUTLOOK_DELTA_RECOVERY_FAILED",
        502,
        cursorRecoverySourceCode ?? error.code,
        cursorRecoveryDiagnostic ?? error.recoveryDiagnostic,
      );
    }
    const status = error.code === "OUTLOOK_TOKEN_REJECTED" || error.code === "OUTLOOK_PERMISSION_REQUIRED" ||
      error.code === "INTEGRATION_TOKEN_EXPIRED" ? "reconnect_required" : "error";
    const failedAt = new Date();
    const requiresReconnect = status === "reconnect_required";
    const nextFailureCount = Math.min((connection.emailSyncFailureCount ?? 0) + 1, 5);
    const retryDelay = outlookSyncBackoffMs(nextFailureCount);
    await db.update(integrationConnections).set({
      emailSyncFailureCount: requiresReconnect ? 0 : nextFailureCount,
      emailSyncRetryAfterAt: requiresReconnect ? null : new Date(failedAt.getTime() + retryDelay),
      updatedAt: failedAt,
    }).where(and(
      eq(integrationConnections.userId, userId),
      eq(integrationConnections.provider, "microsoft_graph"),
      eq(integrationConnections.emailSyncLeaseId, leaseId),
    ));
    await saveEmailCapability(userId, status, error.code, failedAt, error.recoverySourceCode ?? null);
    await saveAudit(userId, "failed", error.code, failedAt);
    throw error;
  } finally {
    await db.update(integrationConnections).set({
      emailSyncLeaseId: null,
      emailSyncLeaseUntil: null,
      updatedAt: new Date(),
    }).where(and(
      eq(integrationConnections.userId, userId),
      eq(integrationConnections.provider, "microsoft_graph"),
      eq(integrationConnections.emailSyncLeaseId, leaseId),
    ));
  }
}

let workerTimer: NodeJS.Timeout | null = null;
let workerRunning = false;

export function scheduledOutlookSyncEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === "test") return false;
  if (env.NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC === "0") return false;
  return env.NODE_ENV === "production" || env.NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC === "1";
}

export function startOutlookEmailSyncWorker(): void {
  if (workerTimer) return;
  if (!scheduledOutlookSyncEnabled()) {
    logger.info(
      { code: "OUTLOOK_SCHEDULED_SYNC_DISABLED" },
      "scheduled Outlook sync is disabled by runtime policy",
    );
    return;
  }
  const run = async () => {
    if (workerRunning) return;
    workerRunning = true;
    try {
      const connections = await db.select().from(integrationConnections).where(and(
        eq(integrationConnections.provider, "microsoft_graph"),
        eq(integrationConnections.status, "connected"),
      ));
      for (const connection of connections) {
        if (!(connection.scopes ?? []).includes("Mail.Read")) continue;
        try {
          const result = await syncOutlookInboxForUser(connection.userId, "scheduled");
          logger.info({
            provider: "microsoft_graph",
            action: "email_incremental_sync",
            cursorRecovery: result.cursorRecovery,
            pagesProcessed: result.pagesProcessed,
          }, "scheduled Outlook email sync completed");
        } catch (error) {
          if (!(error instanceof OutlookEmailSyncError &&
            (error.code === "OUTLOOK_SYNC_IN_PROGRESS" || error.code === "OUTLOOK_SYNC_BACKOFF"))) {
            logger.warn({
              code: error instanceof OutlookEmailSyncError ? error.code : "OUTLOOK_PROVIDER_ERROR",
              ...(error instanceof OutlookEmailSyncError && error.recoverySourceCode
                ? { recoverySourceCode: error.recoverySourceCode } : {}),
              ...(error instanceof OutlookEmailSyncError && error.recoveryDiagnostic
                ? { recoveryDiagnostic: error.recoveryDiagnostic } : {}),
            }, "scheduled Outlook email sync did not complete");
          }
        }
      }
    } catch {
      logger.warn({ code: "OUTLOOK_SYNC_WORKER_UNAVAILABLE" }, "scheduled Outlook email sync worker could not query connected accounts");
    } finally {
      workerRunning = false;
    }
  };
  const initialTimer = setTimeout(() => void run(), 30_000);
  initialTimer.unref();
  workerTimer = setInterval(() => void run(), SYNC_INTERVAL_MS);
  workerTimer.unref();
}
