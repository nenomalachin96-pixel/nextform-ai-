import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const authUsers = pgTable("nextform_auth_users", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("owner"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("nextform_auth_users_email_idx").on(table.email),
]);

export const authSessions = pgTable("nextform_auth_sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("nextform_auth_sessions_token_hash_idx").on(table.tokenHash),
  index("nextform_auth_sessions_user_idx").on(table.userId, table.expiresAt),
]);

export const authPasswordResetTokens = pgTable("nextform_auth_password_reset_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("nextform_auth_reset_token_hash_idx").on(table.tokenHash),
  index("nextform_auth_reset_user_idx").on(table.userId, table.expiresAt),
]);

export const authRateLimits = pgTable("nextform_auth_rate_limits", {
  keyHash: text("key_hash").primaryKey(),
  attemptCount: integer("attempt_count").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull().defaultNow(),
  blockedUntil: timestamp("blocked_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("nextform_auth_rate_limits_updated_idx").on(table.updatedAt),
]);

export const insertAuthUserSchema = createInsertSchema(authUsers);
export const insertAuthSessionSchema = createInsertSchema(authSessions);
export const insertAuthPasswordResetTokenSchema = createInsertSchema(authPasswordResetTokens);
export type AuthUser = typeof authUsers.$inferSelect;
export type NewAuthUser = z.infer<typeof insertAuthUserSchema>;
export type AuthSession = typeof authSessions.$inferSelect;
