import { sql } from "drizzle-orm";
import {
  foreignKey,
  integer,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { workRecords } from "./workspace";
import { acquisitionStrategies } from "./acquisition-strategies";

export type LeadInboxSource = "email" | "instagram" | "tiktok" | "whatsapp" | "website" | "manual" | "business_scraper";
export type LeadInboxStatus = "new" | "in_review" | "to_verify" | "qualified" | "discarded";

export const leadInbox = pgTable("nextform_lead_inbox", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  source: text("source").$type<LeadInboxSource>().notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  name: text("name").notNull(),
  companyName: text("company_name"),
  email: text("email"),
  emailKey: text("email_key"),
  phone: text("phone"),
  phoneKey: text("phone_key"),
  username: text("username"),
  usernameKey: text("username_key"),
  businessDedupeKey: text("business_dedupe_key"),
  sourceUrl: text("source_url"),
  collectedAt: timestamp("collected_at", { withTimezone: true }),
  sector: text("sector"),
  location: text("location"),
  leadScore: integer("lead_score"),
  originalMessage: text("original_message").notNull(),
  lastSource: text("last_source").$type<LeadInboxSource>().notNull(),
  lastMessage: text("last_message").notNull(),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull(),
  status: text("status").$type<LeadInboxStatus>().notNull().default("new"),
  assignedTo: text("assigned_to"),
  clientId: text("client_id"),
  opportunityId: text("opportunity_id"),
  acquisitionStrategyId: text("acquisition_strategy_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.id] }),
  uniqueIndex("nextform_lead_inbox_email_key_idx").on(t.userId, t.emailKey).where(sql`${t.emailKey} is not null`),
  uniqueIndex("nextform_lead_inbox_phone_key_idx").on(t.userId, t.phoneKey).where(sql`${t.phoneKey} is not null`),
  uniqueIndex("nextform_lead_inbox_username_key_idx").on(t.userId, t.usernameKey).where(sql`${t.usernameKey} is not null`),
  uniqueIndex("nextform_lead_inbox_business_dedupe_idx").on(t.userId, t.businessDedupeKey).where(sql`${t.businessDedupeKey} is not null`),
  index("nextform_lead_inbox_status_date_idx").on(t.userId, t.status, t.lastMessageAt),
  index("nextform_lead_inbox_page_idx").on(t.userId, t.lastMessageAt),
  foreignKey({
    columns: [t.userId, t.clientId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_lead_inbox_client_fk",
  }),
  foreignKey({
    columns: [t.userId, t.opportunityId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_lead_inbox_opportunity_fk",
  }),
  foreignKey({
    columns: [t.userId, t.acquisitionStrategyId],
    foreignColumns: [acquisitionStrategies.userId, acquisitionStrategies.id],
    name: "nextform_lead_inbox_acquisition_strategy_fk",
  }).onDelete("restrict"),
]);

export const leadInboxMessages = pgTable("nextform_lead_inbox_messages", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  leadId: text("lead_id").notNull(),
  source: text("source").$type<LeadInboxSource>().notNull(),
  messageReference: text("message_reference"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  originalMessage: text("original_message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  editedAt: timestamp("edited_at", { withTimezone: true }),
}, (t) => [
  primaryKey({ columns: [t.userId, t.id] }),
  foreignKey({
    columns: [t.userId, t.leadId],
    foreignColumns: [leadInbox.userId, leadInbox.id],
    name: "nextform_lead_inbox_messages_lead_fk",
  }).onDelete("cascade"),
  index("nextform_lead_inbox_messages_thread_idx").on(t.userId, t.leadId, t.receivedAt),
  uniqueIndex("nextform_lead_inbox_messages_external_unique")
    .on(t.userId, t.source, t.messageReference)
    .where(sql`${t.messageReference} is not null`),
]);
