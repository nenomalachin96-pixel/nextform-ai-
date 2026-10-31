import { createInsertSchema } from "drizzle-zod";
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { authUsers } from "./auth";

export const testDataSessions = pgTable("nextform_test_data_sessions", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id").notNull().references(() => authUsers.id),
  namespaceUserId: text("namespace_user_id").notNull(),
  scopeTokenHash: text("scope_token_hash").notNull(),
  status: text("status").notNull().default("active"),
  activeRequests: integer("active_requests").notNull().default(0),
  lastRequestAt: timestamp("last_request_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  cleanedAt: timestamp("cleaned_at", { withTimezone: true }),
  cleanupStartedAt: timestamp("cleanup_started_at", { withTimezone: true }),
  cleanupAttempts: integer("cleanup_attempts").notNull().default(0),
  cleanupErrorCode: text("cleanup_error_code"),
  lastDeletedCounts: jsonb("last_deleted_counts").$type<Record<string, number>>().notNull().default({}),
}, (table) => [
  uniqueIndex("nextform_test_data_namespace_idx").on(table.namespaceUserId),
  index("nextform_test_data_owner_expiry_idx").on(table.ownerUserId, table.status, table.expiresAt),
]);

export const testDataAudit = pgTable("nextform_test_data_audit", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id").notNull().references(() => authUsers.id),
  sessionId: text("session_id").notNull(),
  action: text("action").notNull(),
  status: text("status").notNull(),
  deletedCounts: jsonb("deleted_counts").$type<Record<string, number>>().notNull().default({}),
  remainingCounts: jsonb("remaining_counts").$type<Record<string, number>>().notNull().default({}),
  errorCode: text("error_code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("nextform_test_data_audit_owner_idx").on(table.ownerUserId, table.createdAt),
  index("nextform_test_data_audit_session_idx").on(table.sessionId, table.createdAt),
]);

export const insertTestDataSessionSchema = createInsertSchema(testDataSessions);
export type TestDataSession = typeof testDataSessions.$inferSelect;
