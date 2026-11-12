import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import { z } from "zod";
import {
  db,
  integrationAuditLogs,
  integrationCapabilityStates,
  integrationConnections,
} from "@workspace/db";
import {
  CreateOutlookCalendarEventBody,
  ListOutlookCalendarEventsQueryParams,
  ListOutlookCalendarEventsResponse,
  CreateOutlookCalendarEventResponse,
  ListOutlookCalendarEventOperationsResponse,
  RetryOutlookCalendarEventOperationResponse,
} from "@workspace/api-zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail } from "../lib/workspace";
import {
  createMicrosoftCalendarEvent,
  findMicrosoftCalendarEventByTransactionId,
  listMicrosoftCalendarEvents,
} from "../lib/microsoftCalendar";
import {
  decryptProviderToken,
  encryptProviderToken,
  refreshIntegrationAccessToken,
} from "../lib/integrationProviders";
import {
  calendarOperationSummary,
  claimCalendarEventOperation,
  decryptCalendarEventPayload,
  finishCalendarEventOperation,
  getCalendarEventOperation,
  listCalendarEventOperations,
  reserveCalendarEventOperation,
} from "../lib/outlookCalendarEventOperations";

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

type MicrosoftCalendarSession = { accessToken: string; externalAccountId: string };

async function microsoftCalendarSession(uid: string): Promise<MicrosoftCalendarSession> {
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
  if (!connection.externalAccountId) fail(409, "OUTLOOK_CALENDAR_ACCOUNT_UNAVAILABLE");
  const grantedScopes = connection.scopes ?? [];
  if (!grantedScopes.includes("Calendars.ReadWrite") || capability?.status === "reconnect_required") {
    fail(409, "OUTLOOK_CALENDAR_REAUTH_REQUIRED");
  }
  if (!capability) fail(409, "OUTLOOK_CALENDAR_NOT_VERIFIED");
  if (capability.status !== "connected" && capability.status !== "error") {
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
  return { accessToken: token, externalAccountId: connection.externalAccountId };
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

async function recordCalendarSuccess(uid: string, action: string, req: Request) {
  try {
    await recordCalendarResult(uid, "connected", null);
    await audit(uid, action, "success");
  } catch {
    req.log.warn({ code: "OUTLOOK_CALENDAR_STATUS_WRITE_FAILED" }, "Calendar operation saved; status audit could not be updated");
  }
}

router.get("/integration-hub/outlook-calendar/events", async (req, res): Promise<void> => {
  const query = ListOutlookCalendarEventsQueryParams.parse(req.query);
  const start = Date.parse(query.startDateTime);
  const end = Date.parse(query.endDateTime);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > 14 * 24 * 60 * 60_000) {
    fail(400, "OUTLOOK_CALENDAR_INVALID_RANGE");
  }
  const uid = userId(req);
  const { accessToken } = await microsoftCalendarSession(uid);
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
  const session = await microsoftCalendarSession(uid);
  let reservation: Awaited<ReturnType<typeof reserveCalendarEventOperation>>;
  try {
    reservation = await reserveCalendarEventOperation(uid, session.externalAccountId, input);
  } catch (caught) {
    if ((caught as { code?: unknown })?.code === "OUTLOOK_CALENDAR_IDEMPOTENCY_CONFLICT") {
      res.status(409).json({ error: "OUTLOOK_CALENDAR_IDEMPOTENCY_CONFLICT" });
      return;
    }
    throw caught;
  }
  if (!reservation.created) {
    const operation = reservation.operation;
    await audit(uid, "calendar_event_create_replay", operation.status);
    res.status(operation.status === "pending" ? 202 : 200).json(CreateOutlookCalendarEventResponse.parse(
      calendarOperationSummary(operation, operation.status !== "saved"),
    ));
    return;
  }

  let created: Awaited<ReturnType<typeof createMicrosoftCalendarEvent>>;
  try {
    created = await createMicrosoftCalendarEvent(session.accessToken, input);
  } catch (caught) {
    const code = safeCode(caught);
    const status = code === "OUTLOOK_CALENDAR_PERMISSION_REQUIRED" || code === "OUTLOOK_TOKEN_REJECTED"
      ? "reconnect_required" : "error";
    await recordCalendarResult(uid, status, code);
    const rejectedWithoutWrite = [
      "OUTLOOK_CALENDAR_PERMISSION_REQUIRED",
      "OUTLOOK_TOKEN_REJECTED",
      "OUTLOOK_RATE_LIMIT",
    ].includes(code);
    const operationStatus = rejectedWithoutWrite ? "failed" : "pending";
    const updated = await finishCalendarEventOperation(
      uid,
      session.externalAccountId,
      reservation.operation.id,
      reservation.leaseId!,
      operationStatus,
      { errorCode: code },
    );
    const operation = updated ?? await getCalendarEventOperation(uid, reservation.operation.id);
    await audit(uid, "calendar_event_create", operationStatus, code);
    if (!operation) {
      res.status(202).json({ error: "OUTLOOK_CALENDAR_OPERATION_UNAVAILABLE" });
      return;
    }
    const operationCanRetry = operation.externalAccountId === session.externalAccountId
      && status !== "reconnect_required";
    res.status(operationStatus === "pending" ? 202 : 200).json(
      CreateOutlookCalendarEventResponse.parse(calendarOperationSummary(operation, operationCanRetry)),
    );
    return;
  }

  const saved = await finishCalendarEventOperation(
    uid,
    session.externalAccountId,
    reservation.operation.id,
    reservation.leaseId!,
    "saved",
    { eventId: created.id },
  );
  const operation = saved ?? await getCalendarEventOperation(uid, reservation.operation.id);
  if (!operation) {
    res.status(202).json({ error: "OUTLOOK_CALENDAR_OPERATION_UNAVAILABLE" });
    return;
  }
  await recordCalendarSuccess(uid, "calendar_event_create", req);
  res.status(201).json(CreateOutlookCalendarEventResponse.parse(calendarOperationSummary(operation, false)));
});

router.get("/integration-hub/outlook-calendar/event-operations", async (req, res): Promise<void> => {
  const uid = userId(req);
  const [connection, capability] = await Promise.all([
    db.select().from(integrationConnections).where(and(
      eq(integrationConnections.userId, uid),
      eq(integrationConnections.provider, "microsoft_graph"),
    )).limit(1),
    db.select().from(integrationCapabilityStates).where(and(
      eq(integrationCapabilityStates.userId, uid),
      eq(integrationCapabilityStates.capability, "outlook_calendar"),
    )).limit(1),
  ]);
  const currentAccountId = connection[0]?.externalAccountId;
  const canAccessCalendar = Boolean(
    connection[0]?.status === "connected"
    && connection[0]?.accessTokenCiphertext
    && connection[0]?.scopes?.includes("Calendars.ReadWrite")
    && capability[0]
    && capability[0]?.status !== "reconnect_required",
  );
  const rows = currentAccountId ? await listCalendarEventOperations(uid, currentAccountId) : [];
  const operations = rows.map((operation) => calendarOperationSummary(
    operation,
    operation.status !== "saved"
      && canAccessCalendar
      && operation.externalAccountId === currentAccountId,
  ));
  res.json(ListOutlookCalendarEventOperationsResponse.parse({ operations }));
});

router.post("/integration-hub/outlook-calendar/event-operations/:operationId/retry", async (req, res): Promise<void> => {
  const params = z.object({ operationId: z.string().uuid() }).parse(req.params);
  const uid = userId(req);
  const existing = await getCalendarEventOperation(uid, params.operationId);
  if (!existing) {
    res.status(404).json({ error: "OUTLOOK_CALENDAR_OPERATION_NOT_FOUND" });
    return;
  }
  const session = await microsoftCalendarSession(uid);
  if (existing.externalAccountId !== session.externalAccountId) {
    res.status(409).json({ error: "OUTLOOK_CALENDAR_ACCOUNT_CHANGED" });
    return;
  }
  if (existing.status === "saved") {
    res.json(RetryOutlookCalendarEventOperationResponse.parse(calendarOperationSummary(existing, false)));
    return;
  }
  const claim = await claimCalendarEventOperation(uid, session.externalAccountId, existing.id);
  if (!claim) {
    const latest = await getCalendarEventOperation(uid, existing.id);
    if (!latest) {
      res.status(404).json({ error: "OUTLOOK_CALENDAR_OPERATION_NOT_FOUND" });
      return;
    }
    res.status(latest.status === "pending" ? 202 : 200).json(
      RetryOutlookCalendarEventOperationResponse.parse(calendarOperationSummary(
        latest,
        latest.status !== "saved" && latest.externalAccountId === session.externalAccountId,
      )),
    );
    return;
  }

  let stage: "reconcile" | "create" = "reconcile";
  try {
    const payload = decryptCalendarEventPayload(claim.operation);
    const reconciled = await findMicrosoftCalendarEventByTransactionId(session.accessToken, {
      idempotencyKey: claim.operation.idempotencyKey,
      startDateTime: payload.startDateTime,
      endDateTime: payload.endDateTime,
    });
    if (reconciled.eventId) {
      const saved = await finishCalendarEventOperation(
        uid,
        session.externalAccountId,
        claim.operation.id,
        claim.leaseId,
        "saved",
        { eventId: reconciled.eventId },
      );
      const operation = saved ?? await getCalendarEventOperation(uid, claim.operation.id);
      if (!operation) fail(500, "OUTLOOK_CALENDAR_OPERATION_UNAVAILABLE");
      await recordCalendarSuccess(uid, "calendar_event_reconcile", req);
      res.json(RetryOutlookCalendarEventOperationResponse.parse(calendarOperationSummary(operation, false)));
      return;
    }
    if (!reconciled.complete) {
      const pending = await finishCalendarEventOperation(
        uid,
        session.externalAccountId,
        claim.operation.id,
        claim.leaseId,
        "pending",
        { errorCode: "OUTLOOK_CALENDAR_RECONCILIATION_INCOMPLETE" },
      );
      if (!pending) fail(500, "OUTLOOK_CALENDAR_OPERATION_UNAVAILABLE");
      await audit(uid, "calendar_event_reconcile", "pending", "OUTLOOK_CALENDAR_RECONCILIATION_INCOMPLETE");
      res.status(202).json(RetryOutlookCalendarEventOperationResponse.parse(calendarOperationSummary(pending, true)));
      return;
    }

    stage = "create";
    const created = await createMicrosoftCalendarEvent(session.accessToken, {
      ...payload,
      idempotencyKey: claim.operation.idempotencyKey,
    });
    const saved = await finishCalendarEventOperation(
      uid,
      session.externalAccountId,
      claim.operation.id,
      claim.leaseId,
      "saved",
      { eventId: created.id },
    );
    const operation = saved ?? await getCalendarEventOperation(uid, claim.operation.id);
    if (!operation) fail(500, "OUTLOOK_CALENDAR_OPERATION_UNAVAILABLE");
    await recordCalendarSuccess(uid, "calendar_event_reconcile", req);
    res.json(RetryOutlookCalendarEventOperationResponse.parse(calendarOperationSummary(operation, false)));
  } catch (caught) {
    const code = safeCode(caught);
    const status = code === "OUTLOOK_CALENDAR_PERMISSION_REQUIRED" || code === "OUTLOOK_TOKEN_REJECTED"
      ? "reconnect_required" : "error";
    await recordCalendarResult(uid, status, code);
    const rejectedWithoutWrite = stage === "create" && [
      "OUTLOOK_CALENDAR_PERMISSION_REQUIRED",
      "OUTLOOK_TOKEN_REJECTED",
      "OUTLOOK_RATE_LIMIT",
    ].includes(code);
    const operationStatus = rejectedWithoutWrite ? "failed" : "pending";
    const operation = await finishCalendarEventOperation(
      uid,
      session.externalAccountId,
      claim.operation.id,
      claim.leaseId,
      operationStatus,
      { errorCode: code },
    );
    await audit(uid, "calendar_event_reconcile", operationStatus, code);
    if (!operation) {
      res.status(202).json({ error: "OUTLOOK_CALENDAR_OPERATION_UNAVAILABLE" });
      return;
    }
    res.status(operationStatus === "pending" ? 202 : 200).json(
      RetryOutlookCalendarEventOperationResponse.parse(calendarOperationSummary(
        operation,
        operationStatus === "pending" && status !== "reconnect_required",
      )),
    );
  }
});

export default router;
