import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { z } from "zod";
import {
  db,
  integrationAuditLogs,
  integrationCapabilityStates,
  integrationConnections,
} from "@workspace/db";
import {
  CreateOutlookCalendarEventBody,
  CreateOutlookCalendarEventResponse,
  ListOutlookCalendarEventsQueryParams,
  ListOutlookCalendarEventsResponse,
} from "@workspace/api-zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail } from "../lib/workspace";
import { createMicrosoftCalendarEvent, listMicrosoftCalendarEvents } from "../lib/microsoftCalendar";
import {
  decryptProviderToken,
  encryptProviderToken,
  refreshIntegrationAccessToken,
} from "../lib/integrationProviders";

const router: IRouter = Router();
router.use(privateAccess);

const EventParams = z.object({
  subject: z.string().trim().min(1).max(255),
  description: z.string().max(4000).optional(),
  startDateTime: z.string().datetime({ offset: true }),
  endDateTime: z.string().datetime({ offset: true }),
  timeZone: z.string().trim().min(1).max(100),
  location: z.string().trim().max(300).optional(),
  confirmed: z.literal(true),
  idempotencyKey: z.string().uuid(),
});

function safeCode(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && /^OUTLOOK_[A-Z0-9_]{2,70}$/.test(code)
    ? code : "OUTLOOK_CALENDAR_PROVIDER_ERROR";
}

function validateTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

async function audit(uid: string, action: string, status: string, errorCode: string | null = null) {
  await db.insert(integrationAuditLogs).values({
    id: randomUUID(),
    userId: uid,
    provider: "microsoft_graph",
    action,
    status,
    errorCode,
    createdAt: new Date(),
  });
}

async function microsoftCalendarToken(uid: string): Promise<string> {
  const [[connection], [capability]] = await Promise.all([
    db.select().from(integrationConnections).where(and(
      eq(integrationConnections.userId, uid),
      eq(integrationConnections.provider, "microsoft_graph"),
    )).limit(1),
    db.select().from(integrationCapabilityStates).where(and(
      eq(integrationCapabilityStates.userId, uid),
      eq(integrationCapabilityStates.capability, "outlook_calendar"),
    )).limit(1),
  ]);
  if (!connection?.accessTokenCiphertext || connection.status !== "connected") fail(409, "INTEGRATION_NOT_CONNECTED");
  const grantedScopes = connection.scopes ?? [];
  if (!grantedScopes.includes("Calendars.ReadWrite") || capability?.status === "reconnect_required") {
    fail(409, "OUTLOOK_CALENDAR_REAUTH_REQUIRED");
  }
  if (!capability) fail(409, "OUTLOOK_CALENDAR_NOT_VERIFIED");
  if (capability.status !== "connected") {
    fail(409, capability.lastError ?? "OUTLOOK_CALENDAR_NOT_VERIFIED");
  }

  let token: string;
  try {
    token = decryptProviderToken(
      connection.accessTokenCiphertext,
      connection.accessTokenIv,
      connection.accessTokenTag,
      "microsoft_graph",
    );
    if (connection.tokenExpiresAt && connection.tokenExpiresAt.getTime() <= Date.now()) {
      if (!connection.refreshTokenCiphertext) fail(409, "INTEGRATION_TOKEN_EXPIRED");
      const refreshToken = decryptProviderToken(
        connection.refreshTokenCiphertext,
        connection.refreshTokenIv,
        connection.refreshTokenTag,
        "microsoft_graph",
      );
      const refreshed = await refreshIntegrationAccessToken("microsoft_graph", refreshToken);
      const encrypted = encryptProviderToken(refreshed.accessToken, "microsoft_graph");
      const encryptedRefresh = refreshed.refreshToken
        ? encryptProviderToken(refreshed.refreshToken, "microsoft_graph") : null;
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
      }).where(and(
        eq(integrationConnections.userId, uid),
        eq(integrationConnections.provider, "microsoft_graph"),
      ));
      token = refreshed.accessToken;
    }
  } catch (caught) {
    const code = safeCode(caught);
    await db.update(integrationCapabilityStates).set({
      status: "error",
      lastError: code,
      updatedAt: new Date(),
    }).where(and(
      eq(integrationCapabilityStates.userId, uid),
      eq(integrationCapabilityStates.capability, "outlook_calendar"),
    ));
    throw caught;
  }
  return token;
}

async function recordCalendarResult(uid: string, status: "connected" | "reconnect_required" | "error", errorCode: string | null) {
  const now = new Date();
  await db.insert(integrationCapabilityStates).values({
    userId: uid,
    capability: "outlook_calendar",
    status,
    lastError: errorCode,
    lastCheckedAt: now,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: [integrationCapabilityStates.userId, integrationCapabilityStates.capability],
    set: { status, lastError: errorCode, lastCheckedAt: now, updatedAt: now },
  });
}

router.get("/integration-hub/outlook-calendar/events", async (req, res): Promise<void> => {
  const query = ListOutlookCalendarEventsQueryParams.parse(req.query);
  const start = Date.parse(query.startDateTime);
  const end = Date.parse(query.endDateTime);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > 14 * 24 * 60 * 60_000) {
    fail(400, "OUTLOOK_CALENDAR_INVALID_RANGE");
  }
  const uid = userId(req);
  const accessToken = await microsoftCalendarToken(uid);
  const checkedAt = new Date();
  try {
    const events = await listMicrosoftCalendarEvents(
      accessToken,
      new Date(start).toISOString(),
      new Date(end).toISOString(),
    );
    await recordCalendarResult(uid, "connected", null);
    await audit(uid, "calendar_read", "success");
    res.json(ListOutlookCalendarEventsResponse.parse({
      events,
      startDateTime: new Date(start).toISOString(),
      endDateTime: new Date(end).toISOString(),
      checkedAt: checkedAt.toISOString(),
    }));
  } catch (caught) {
    const code = safeCode(caught);
    const status = code === "OUTLOOK_CALENDAR_PERMISSION_REQUIRED" || code === "OUTLOOK_TOKEN_REJECTED"
      ? "reconnect_required" : "error";
    await recordCalendarResult(uid, status, code);
    await audit(uid, "calendar_read", "failed", code);
    res.status(status === "reconnect_required" ? 409 : 502).json({ error: code });
  }
});

router.post("/integration-hub/outlook-calendar/events", async (req, res): Promise<void> => {
  const input = EventParams.parse(req.body);
  if (!validateTimeZone(input.timeZone)) fail(400, "OUTLOOK_CALENDAR_INVALID_TIMEZONE");
  const start = Date.parse(input.startDateTime);
  const end = Date.parse(input.endDateTime);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > 24 * 60 * 60_000) {
    fail(400, "OUTLOOK_CALENDAR_INVALID_RANGE");
  }
  const uid = userId(req);
  const accessToken = await microsoftCalendarToken(uid);
  try {
    const created = await createMicrosoftCalendarEvent(accessToken, input);
    const createdAt = new Date().toISOString();
    await recordCalendarResult(uid, "connected", null);
    await audit(uid, "calendar_event_create", "success");
    res.status(201).json(CreateOutlookCalendarEventResponse.parse({ ...created, createdAt }));
  } catch (caught) {
    const code = safeCode(caught);
    const status = code === "OUTLOOK_CALENDAR_PERMISSION_REQUIRED" || code === "OUTLOOK_TOKEN_REJECTED"
      ? "reconnect_required" : "error";
    await recordCalendarResult(uid, status, code);
    await audit(uid, "calendar_event_create", "failed", code);
    res.status(status === "reconnect_required" ? 409 : 502).json({ error: code });
  }
});

export default router;
