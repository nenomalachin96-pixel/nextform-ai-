import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { workRecords } from "./workspace";

export type AgentJsonSchema = Record<string, unknown>;
export type AiEventType =
  | "lead.created"
  | "opportunity.created"
  | "activity.created"
  | "document.uploaded"
  | "agent.completed";
export type ApiKeyScope =
  | "events:read"
  | "leads:write";
export type AiDiagnosticTestType = "text" | "structured" | "crm_tool_simulation";
export type AiDiagnosticKeyStatus = "not_configured" | "present_unverified" | "valid" | "rejected";

export const agentInstructionVersions = pgTable("nextform_agent_instruction_versions", {
  userId: text("user_id").notNull(),
  agentId: text("agent_id").notNull(),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  instructions: text("instructions").notNull().default(""),
  context: text("context").notNull().default(""),
  constraints: text("constraints").notNull().default(""),
  outputSchema: jsonb("output_schema").$type<AgentJsonSchema | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.agentId, t.version] }),
  foreignKey({
    columns: [t.userId, t.agentId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_agent_instruction_versions_agent_fk",
  }).onDelete("cascade"),
  index("nextform_agent_instruction_versions_history_idx").on(t.userId, t.agentId, t.createdAt),
]);

export const apiKeys = pgTable("nextform_api_keys", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  scopes: jsonb("scopes").$type<ApiKeyScope[]>().notNull().default([]),
  requestWindowStartedAt: timestamp("request_window_started_at", { withTimezone: true }),
  requestCount: integer("request_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("nextform_api_keys_hash_idx").on(t.keyHash),
  index("nextform_api_keys_user_idx").on(t.userId, t.createdAt),
]);

export const apiWebhooks = pgTable("nextform_api_webhooks", {
  id: text("id").notNull(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  targetUrl: text("target_url").notNull(),
  eventTypes: jsonb("event_types").$type<AiEventType[]>().notNull().default([]),
  enabled: boolean("enabled").notNull().default(false),
  signingSecretCiphertext: text("signing_secret_ciphertext").notNull(),
  signingSecretIv: text("signing_secret_iv").notNull(),
  signingSecretTag: text("signing_secret_tag").notNull(),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  lastStatus: integer("last_status"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.id, t.userId], name: "nextform_api_webhooks_user_id_id_pk" }),
  uniqueIndex("nextform_api_webhooks_id_idx").on(t.id),
  index("nextform_api_webhooks_user_idx").on(t.userId, t.createdAt),
]);

export const domainEvents = pgTable("nextform_domain_events", {
  id: text("id").notNull(),
  userId: text("user_id").notNull(),
  eventType: text("event_type").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.id, t.userId], name: "nextform_domain_events_user_id_id_pk" }),
  uniqueIndex("nextform_domain_events_id_idx").on(t.id),
  index("nextform_domain_events_user_created_idx").on(t.userId, t.createdAt),
  index("nextform_domain_events_user_type_idx").on(t.userId, t.eventType, t.createdAt),
]);

export const webhookDeliveries = pgTable("nextform_webhook_deliveries", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  webhookId: text("webhook_id").notNull(),
  eventId: text("event_id").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  responseStatus: integer("response_status"),
  errorCode: text("error_code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("nextform_webhook_delivery_event_idx").on(t.webhookId, t.eventId),
  index("nextform_webhook_delivery_queue_idx").on(t.status, t.nextAttemptAt),
  foreignKey({
    columns: [t.webhookId, t.userId],
    foreignColumns: [apiWebhooks.id, apiWebhooks.userId],
    name: "nextform_webhook_deliveries_webhook_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [t.eventId, t.userId],
    foreignColumns: [domainEvents.id, domainEvents.userId],
    name: "nextform_webhook_deliveries_event_fk",
  }).onDelete("cascade"),
]);

export const aiDiagnosticRuns = pgTable("nextform_ai_diagnostic_runs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  agentId: text("agent_id").notNull(),
  testType: text("test_type").$type<AiDiagnosticTestType>().notNull(),
  status: text("status").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  latencyMs: integer("latency_ms").notNull(),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  fallbackUsed: boolean("fallback_used").notNull().default(false),
  testedAt: timestamp("tested_at", { withTimezone: true }).notNull().defaultNow(),
  errorCode: text("error_code"),
  keyStatus: text("key_status").$type<AiDiagnosticKeyStatus>().notNull(),
}, (t) => [
  index("nextform_ai_diagnostic_runs_owner_time_idx").on(t.userId, t.testedAt),
]);

export const aiDiagnosticCalls = pgTable("nextform_ai_diagnostic_calls", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  runId: text("run_id").notNull(),
  calledAt: timestamp("called_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("nextform_ai_diagnostic_calls_owner_time_idx").on(t.userId, t.calledAt),
  index("nextform_ai_diagnostic_calls_run_idx").on(t.runId),
]);
