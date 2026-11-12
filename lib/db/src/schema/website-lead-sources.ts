import { boolean, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const websiteLeadSources = pgTable("nextform_website_lead_sources", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  name: text("name").notNull(),
  origin: text("origin").notNull(),
  privacyNotice: text("privacy_notice").notNull(),
  privacyNoticeVersion: text("privacy_notice_version").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  signingSecretCiphertext: text("signing_secret_ciphertext"),
  signingSecretIv: text("signing_secret_iv"),
  signingSecretTag: text("signing_secret_tag"),
  requestWindowStartedAt: timestamp("request_window_started_at", { withTimezone: true }),
  requestCount: integer("request_count").notNull().default(0),
  domainVerifiedAt: timestamp("domain_verified_at", { withTimezone: true }),
  privacyReviewedAt: timestamp("privacy_reviewed_at", { withTimezone: true }),
  signingSecretInstalledAt: timestamp("signing_secret_installed_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.id] }),
  uniqueIndex("nextform_website_lead_source_id_idx").on(t.id),
  uniqueIndex("nextform_website_lead_source_origin_idx").on(t.userId, t.origin),
  index("nextform_website_lead_source_user_idx").on(t.userId, t.createdAt),
]);

export const websiteLeadSubmissionReceipts = pgTable("nextform_website_lead_submission_receipts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  sourceId: text("source_id").notNull(),
  nonceHash: text("nonce_hash").notNull(),
  leadId: text("lead_id"),
  privacyNoticeVersion: text("privacy_notice_version").notNull(),
  consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  spam: boolean("spam").notNull().default(false),
}, (t) => [
  uniqueIndex("nextform_website_lead_receipt_replay_idx").on(t.sourceId, t.nonceHash),
  index("nextform_website_lead_receipt_user_idx").on(t.userId, t.receivedAt),
  foreignKey({
    columns: [t.userId, t.sourceId],
    foreignColumns: [websiteLeadSources.userId, websiteLeadSources.id],
    name: "nextform_website_lead_receipt_source_fk",
  }).onDelete("cascade"),
]);
