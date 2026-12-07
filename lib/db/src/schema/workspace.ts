import { pgTable, text, jsonb, timestamp, primaryKey, integer, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

export const workRecords = pgTable("nextform_records", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  kind: text("kind").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.id] }),
  index("nextform_records_owner_kind_updated_idx").on(t.userId, t.kind, t.updatedAt),
]);

export const workSettings = pgTable("nextform_settings", {
  userId: text("user_id").primaryKey(),
  language: text("language").notNull().default("it"),
  model: text("model").notNull().default("gpt-4o-mini"),
  maxTokens: integer("max_tokens").notNull().default(1024),
  maxMonthlyTokens: integer("max_monthly_tokens").notNull().default(250000),
  lastTest: text("last_test").notNull().default("never"),
  lastTestError: text("last_test_error"),
  // Plain-text signature added under the logo in emails sent from Outlook.
  emailSignature: text("email_signature").notNull().default(""),
});

export const workUsage = pgTable("nextform_usage", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  reservedTokens: integer("reserved_tokens").notNull().default(0),
  status: text("status").notNull().default("pending"),
});

export const insertWorkRecordSchema = createInsertSchema(workRecords);
export type StoredWorkRecord = typeof workRecords.$inferSelect;
