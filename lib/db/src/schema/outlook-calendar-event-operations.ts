import { index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export type OutlookCalendarEventOperationStatus = "pending" | "saved" | "failed";

export const outlookCalendarEventOperations = pgTable("nextform_outlook_calendar_event_operations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  externalAccountId: text("external_account_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  requestHash: text("request_hash").notNull(),
  payloadCiphertext: text("payload_ciphertext").notNull(),
  payloadIv: text("payload_iv").notNull(),
  payloadTag: text("payload_tag").notNull(),
  status: text("status").$type<OutlookCalendarEventOperationStatus>().notNull().default("pending"),
  eventId: text("event_id"),
  lastError: text("last_error"),
  attempts: integer("attempts").notNull().default(0),
  leaseId: text("lease_id"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("nextform_calendar_event_operation_dedupe_idx")
    .on(table.userId, table.externalAccountId, table.idempotencyKey),
  index("nextform_calendar_event_operation_user_time_idx")
    .on(table.userId, table.externalAccountId, table.updatedAt),
  index("nextform_calendar_event_operation_lease_idx")
    .on(table.status, table.leaseUntil),
]);

export type OutlookCalendarEventOperation = typeof outlookCalendarEventOperations.$inferSelect;
