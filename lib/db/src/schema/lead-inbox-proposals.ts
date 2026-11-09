import { sql } from "drizzle-orm";
import { foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { leadInbox } from "./lead-inbox";

export type LeadInboxProposalType = "opportunity" | "follow_up";
export type LeadInboxProposalStatus = "draft" | "accepted" | "rejected";

export const leadInboxProposals = pgTable("nextform_lead_inbox_proposals", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  leadId: text("lead_id").notNull(),
  type: text("type").$type<LeadInboxProposalType>().notNull(),
  status: text("status").$type<LeadInboxProposalStatus>().notNull().default("draft"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  version: integer("version").notNull().default(1),
  linkedRecordId: text("linked_record_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  uniqueIndex("nextform_lead_proposals_type_unique").on(table.userId, table.leadId, table.type),
  index("nextform_lead_proposals_status_idx").on(table.userId, table.leadId, table.status),
  foreignKey({
    columns: [table.userId, table.leadId],
    foreignColumns: [leadInbox.userId, leadInbox.id],
    name: "nextform_lead_proposals_lead_fk",
  }).onDelete("cascade"),
]);

