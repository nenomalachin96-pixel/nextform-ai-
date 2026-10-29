import { foreignKey, index, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { workRecords } from "./workspace";

export const socialAccounts = pgTable("nextform_social_accounts", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  platform: text("platform").notNull(),
  externalAccountId: text("external_account_id").notNull(),
  accountName: text("account_name").notNull(),
  accountType: text("account_type"),
  status: text("status").notNull(),
  accessTokenCiphertext: text("access_token_ciphertext"),
  accessTokenIv: text("access_token_iv"),
  accessTokenTag: text("access_token_tag"),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
  tokenLastRefreshedAt: timestamp("token_last_refreshed_at", { withTimezone: true }),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  metrics: jsonb("metrics").$type<Record<string, number>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.id] }),
  uniqueIndex("nextform_social_accounts_external_idx").on(t.userId, t.platform, t.externalAccountId),
]);

export const socialQueueItems = pgTable("nextform_social_queue", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  draftId: text("draft_id").notNull(),
  platform: text("platform").notNull(),
  accountId: text("account_id"),
  status: text("status").notNull(),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  externalPostId: text("external_post_id"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  metrics: jsonb("metrics").$type<Record<string, number>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.id] }),
  foreignKey({
    columns: [t.userId, t.draftId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_social_queue_draft_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [t.userId, t.accountId],
    foreignColumns: [socialAccounts.userId, socialAccounts.id],
    name: "nextform_social_queue_account_fk",
  }).onDelete("cascade"),
  index("nextform_social_queue_schedule_idx").on(t.userId, t.scheduledAt, t.createdAt),
]);

export const socialConnectionStates = pgTable("nextform_social_connection_states", {
  userId: text("user_id").notNull(),
  platform: text("platform").notNull(),
  status: text("status").notNull(),
  lastError: text("last_error"),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.platform] })]);

export const socialOAuthStates = pgTable("nextform_social_oauth_states", {
  id: text("id").notNull(),
  userId: text("user_id").notNull(),
  platform: text("platform").notNull(),
  stateHash: text("state_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [
  primaryKey({ columns: [t.id, t.userId], name: "nextform_social_oauth_states_user_id_id_pk" }),
  uniqueIndex("nextform_social_oauth_state_hash_idx").on(t.stateHash),
  index("nextform_social_oauth_expiry_idx").on(t.expiresAt),
]);
