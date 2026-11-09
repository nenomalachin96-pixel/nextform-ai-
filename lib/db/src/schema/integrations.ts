import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export type AppIntegrationProvider =
  | "microsoft_graph"
  | "google_calendar"
  | "whatsapp_cloud"
  | "instagram_graph"
  | "tiktok_business";

export type IntegrationRuleKey =
  | "email_request_to_lead"
  | "qualified_lead_to_opportunity_proposal"
  | "won_opportunity_to_onboarding_activity"
  | "appointment_request_to_calendar_proposal"
  | "social_message_to_lead_inbox";

export const integrationConnections = pgTable("nextform_integration_connections", {
  userId: text("user_id").notNull(),
  provider: text("provider").$type<AppIntegrationProvider>().notNull(),
  status: text("status").notNull().default("not_connected"),
  externalAccountId: text("external_account_id"),
  accountName: text("account_name"),
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  accessTokenCiphertext: text("access_token_ciphertext"),
  accessTokenIv: text("access_token_iv"),
  accessTokenTag: text("access_token_tag"),
  refreshTokenCiphertext: text("refresh_token_ciphertext"),
  refreshTokenIv: text("refresh_token_iv"),
  refreshTokenTag: text("refresh_token_tag"),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  lastEmailSyncAt: timestamp("last_email_sync_at", { withTimezone: true }),
  lastEmailManualSyncAt: timestamp("last_email_manual_sync_at", { withTimezone: true }),
  emailSyncBaselineAt: timestamp("email_sync_baseline_at", { withTimezone: true }),
  emailDeltaCursorCiphertext: text("email_delta_cursor_ciphertext"),
  emailDeltaCursorIv: text("email_delta_cursor_iv"),
  emailDeltaCursorTag: text("email_delta_cursor_tag"),
  emailSyncLeaseId: text("email_sync_lease_id"),
  emailSyncLeaseUntil: timestamp("email_sync_lease_until", { withTimezone: true }),
  emailSyncFailureCount: integer("email_sync_failure_count").notNull().default(0),
  emailSyncRetryAfterAt: timestamp("email_sync_retry_after_at", { withTimezone: true }),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.provider] }),
  index("nextform_integration_connections_status_idx").on(t.provider, t.status, t.updatedAt),
]);

export const integrationOAuthStates = pgTable("nextform_integration_oauth_states", {
  id: text("id").notNull(),
  userId: text("user_id").notNull(),
  provider: text("provider").$type<AppIntegrationProvider>().notNull(),
  stateHash: text("state_hash").notNull(),
  verifierCiphertext: text("verifier_ciphertext"),
  verifierIv: text("verifier_iv"),
  verifierTag: text("verifier_tag"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.id, t.userId] }),
  uniqueIndex("nextform_integration_oauth_state_hash_idx").on(t.stateHash),
  index("nextform_integration_oauth_expiry_idx").on(t.expiresAt),
]);

export const integrationAuditLogs = pgTable("nextform_integration_audit_logs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  provider: text("provider").notNull(),
  action: text("action").notNull(),
  status: text("status").notNull(),
  errorCode: text("error_code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("nextform_integration_audit_user_time_idx").on(t.userId, t.createdAt),
  index("nextform_integration_audit_provider_time_idx").on(t.userId, t.provider, t.createdAt),
]);

export const integrationAutomationRules = pgTable("nextform_integration_automation_rules", {
  userId: text("user_id").notNull(),
  ruleKey: text("rule_key").$type<IntegrationRuleKey>().notNull(),
  enabled: boolean("enabled").notNull().default(false),
  paused: boolean("paused").notNull().default(true),
  requireConfirmation: boolean("require_confirmation").notNull().default(true),
  retryLimit: integer("retry_limit").notNull().default(2),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.ruleKey] }),
  index("nextform_integration_rules_enabled_idx").on(t.userId, t.enabled, t.paused),
]);

export const integrationAutomationRuns = pgTable("nextform_integration_automation_runs", {
  id: text("id").notNull(),
  userId: text("user_id").notNull(),
  externalAccountId: text("external_account_id"),
  ruleKey: text("rule_key").$type<IntegrationRuleKey>().notNull(),
  provider: text("provider").notNull(),
  externalEventId: text("external_event_id").notNull(),
  eventType: text("event_type").notNull(),
  status: text("status").notNull().default("awaiting_confirmation"),
  preview: jsonb("preview").$type<Record<string, unknown>>().notNull().default({}),
  payloadCiphertext: text("payload_ciphertext").notNull(),
  payloadIv: text("payload_iv").notNull(),
  payloadTag: text("payload_tag").notNull(),
  attempts: integer("attempts").notNull().default(0),
  resultRecordId: text("result_record_id"),
  lastError: text("last_error"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.id, t.userId] }),
  uniqueIndex("nextform_integration_automation_dedupe_idx")
    .on(t.userId, t.provider, t.ruleKey, t.externalAccountId, t.externalEventId),
  uniqueIndex("nextform_integration_automation_legacy_dedupe_idx")
    .on(t.userId, t.provider, t.ruleKey, t.externalEventId)
    .where(sql`${t.externalAccountId} is null`),
  index("nextform_integration_automation_queue_idx").on(t.userId, t.status, t.receivedAt),
]);
