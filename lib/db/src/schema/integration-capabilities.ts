import { index, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export type IntegrationCapabilityId = "email" | "outlook_calendar";
export type IntegrationCapabilityStatus =
  | "connected"
  | "configured"
  | "not_connected"
  | "reconnect_required"
  | "error";

export const integrationCapabilityStates = pgTable("nextform_integration_capability_states", {
  userId: text("user_id").notNull(),
  capability: text("capability").$type<IntegrationCapabilityId>().notNull(),
  status: text("status").$type<IntegrationCapabilityStatus>().notNull().default("not_connected"),
  lastError: text("last_error"),
  lastErrorContext: text("last_error_context"),
  lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.capability] }),
  index("nextform_integration_capability_status_idx").on(table.userId, table.status, table.updatedAt),
]);
