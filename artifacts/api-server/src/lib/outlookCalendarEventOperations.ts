import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  db,
  outlookCalendarEventOperations,
  type OutlookCalendarEventOperation,
  type OutlookCalendarEventOperationStatus,
} from "@workspace/db";
import { decryptIntegrationValue, encryptIntegrationValue } from "./integrationSecurity";

const PAYLOAD_PURPOSE = "outlook-calendar-event-payload";
const LEASE_MS = 60_000;

export type CalendarEventPayload = {
  subject: string;
  description?: string;
  startDateTime: string;
  endDateTime: string;
  timeZone: string;
  location?: string;
  idempotencyKey: string;
};

function canonicalPayload(input: CalendarEventPayload) {
  return {
    subject: input.subject.trim(),
    description: input.description ?? "",
    startDateTime: new Date(input.startDateTime).toISOString(),
    endDateTime: new Date(input.endDateTime).toISOString(),
    timeZone: input.timeZone,
    location: input.location?.trim() ?? "",
  };
}

function encryptedPayload(input: CalendarEventPayload) {
  const serialized = JSON.stringify(canonicalPayload(input));
  const encrypted = encryptIntegrationValue(serialized, PAYLOAD_PURPOSE);
  return {
    serialized,
    requestHash: createHash("sha256").update(serialized).digest("hex"),
    payloadCiphertext: encrypted.ciphertext,
    payloadIv: encrypted.iv,
    payloadTag: encrypted.tag,
  };
}

export function decryptCalendarEventPayload(operation: OutlookCalendarEventOperation): Omit<CalendarEventPayload, "idempotencyKey"> {
  const decoded = JSON.parse(decryptIntegrationValue(
    operation.payloadCiphertext,
    operation.payloadIv,
    operation.payloadTag,
    PAYLOAD_PURPOSE,
  )) as Omit<CalendarEventPayload, "idempotencyKey">;
  return decoded;
}

export async function reserveCalendarEventOperation(
  userId: string,
  externalAccountId: string,
  input: CalendarEventPayload,
) {
  const now = new Date();
  const leaseId = randomUUID();
  const payload = encryptedPayload(input);
  const [inserted] = await db.insert(outlookCalendarEventOperations).values({
    id: randomUUID(),
    userId,
    externalAccountId,
    idempotencyKey: input.idempotencyKey,
    requestHash: payload.requestHash,
    payloadCiphertext: payload.payloadCiphertext,
    payloadIv: payload.payloadIv,
    payloadTag: payload.payloadTag,
    status: "pending",
    attempts: 1,
    leaseId,
    leaseUntil: new Date(now.getTime() + LEASE_MS),
    confirmedAt: now,
    createdAt: now,
    updatedAt: now,
  }).onConflictDoNothing({
    target: [
      outlookCalendarEventOperations.userId,
      outlookCalendarEventOperations.externalAccountId,
      outlookCalendarEventOperations.idempotencyKey,
    ],
  }).returning();

  if (inserted) return { operation: inserted, leaseId, created: true as const };
  const [existing] = await db.select().from(outlookCalendarEventOperations).where(and(
    eq(outlookCalendarEventOperations.userId, userId),
    eq(outlookCalendarEventOperations.externalAccountId, externalAccountId),
    eq(outlookCalendarEventOperations.idempotencyKey, input.idempotencyKey),
  )).limit(1);
  if (!existing) throw Object.assign(new Error("OUTLOOK_CALENDAR_OPERATION_UNAVAILABLE"), { code: "OUTLOOK_CALENDAR_OPERATION_UNAVAILABLE" });
  if (existing.requestHash !== payload.requestHash) {
    throw Object.assign(new Error("OUTLOOK_CALENDAR_IDEMPOTENCY_CONFLICT"), {
      code: "OUTLOOK_CALENDAR_IDEMPOTENCY_CONFLICT",
      status: 409,
    });
  }
  return { operation: existing, leaseId: null, created: false as const };
}

export async function getCalendarEventOperation(userId: string, operationId: string) {
  const [operation] = await db.select().from(outlookCalendarEventOperations).where(and(
    eq(outlookCalendarEventOperations.id, operationId),
    eq(outlookCalendarEventOperations.userId, userId),
  )).limit(1);
  return operation ?? null;
}

export async function listCalendarEventOperations(userId: string, externalAccountId: string, limit = 100) {
  return db.select().from(outlookCalendarEventOperations)
    .where(and(
      eq(outlookCalendarEventOperations.userId, userId),
      eq(outlookCalendarEventOperations.externalAccountId, externalAccountId),
    ))
    .orderBy(desc(outlookCalendarEventOperations.updatedAt))
    .limit(limit);
}

export async function claimCalendarEventOperation(
  userId: string,
  externalAccountId: string,
  operationId: string,
) {
  const now = new Date();
  const leaseId = randomUUID();
  const [claimed] = await db.update(outlookCalendarEventOperations).set({
    status: "pending",
    lastError: null,
    attempts: sql`${outlookCalendarEventOperations.attempts} + 1`,
    leaseId,
    leaseUntil: new Date(now.getTime() + LEASE_MS),
    updatedAt: now,
  }).where(and(
    eq(outlookCalendarEventOperations.id, operationId),
    eq(outlookCalendarEventOperations.userId, userId),
    eq(outlookCalendarEventOperations.externalAccountId, externalAccountId),
    inArray(outlookCalendarEventOperations.status, ["pending", "failed"]),
    or(
      isNull(outlookCalendarEventOperations.leaseUntil),
      lt(outlookCalendarEventOperations.leaseUntil, now),
    ),
  )).returning();
  return claimed ? { operation: claimed, leaseId } : null;
}

export async function finishCalendarEventOperation(
  userId: string,
  externalAccountId: string,
  operationId: string,
  leaseId: string,
  status: OutlookCalendarEventOperationStatus,
  options: { eventId?: string | null; errorCode?: string | null } = {},
) {
  const now = new Date();
  const [updated] = await db.update(outlookCalendarEventOperations).set({
    status,
    eventId: options.eventId ?? null,
    lastError: options.errorCode ?? null,
    leaseId: null,
    leaseUntil: null,
    updatedAt: now,
  }).where(and(
    eq(outlookCalendarEventOperations.id, operationId),
    eq(outlookCalendarEventOperations.userId, userId),
    eq(outlookCalendarEventOperations.externalAccountId, externalAccountId),
    eq(outlookCalendarEventOperations.leaseId, leaseId),
  )).returning();
  return updated ?? null;
}

export function calendarOperationSummary(
  operation: OutlookCalendarEventOperation,
  canRetry: boolean,
) {
  const payload = decryptCalendarEventPayload(operation);
  return {
    id: operation.eventId,
    operationId: operation.id,
    status: operation.status,
    eventId: operation.eventId,
    subject: payload.subject,
    startDateTime: payload.startDateTime,
    endDateTime: payload.endDateTime,
    errorCode: operation.lastError,
    canRetry,
    createdAt: operation.createdAt.toISOString(),
    updatedAt: operation.updatedAt.toISOString(),
  };
}
