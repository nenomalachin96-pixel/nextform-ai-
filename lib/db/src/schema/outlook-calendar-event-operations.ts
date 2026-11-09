import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export type OutlookCalendarEventOperationStatus = "pending" | "saved" | "failed";

export type OutlookCalendarEventRequest = {
  subject: string;
  description?: string;
  startDateTime: string;
  endDateTime: string;
  timeZone: string;
  location?: string;
};

export const outlookCalendarEventOperations = pgTable("nextform_outlook_calendar_event_operations", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  activityId: text("activity_id"),
  status: text("status").$type<OutlookCalendarEventOperationStatus>().notNull().default("pending"),
  graphEventId: text("graph_event_id"),
  requestHash: text("request_hash").notNull(),
  requestPayload: jsonb("request_payload").$type<OutlookCalendarEventRequest>().notNull(),
  errorCode: text("error_code"),
  attemptCount: integer("attempt_count").notNull().default(0),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  uniqueIndex("nextform_outlook_calendar_event_idempotency_unique").on(table.userId, table.idempotencyKey),
  uniqueIndex("nextform_outlook_calendar_event_activity_unique")
    .on(table.userId, table.activityId)
    .where(sql`${table.activityId} is not null`),
  index("nextform_outlook_calendar_event_status_idx").on(table.userId, table.status, table.updatedAt),
]);

