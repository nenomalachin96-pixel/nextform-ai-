import {
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { acquisitionStrategies } from "./acquisition-strategies";
import { businessScraperCandidates, businessScraperScans } from "./business-scraper";
import { leadInbox } from "./lead-inbox";
import { workRecords } from "./workspace";

/**
 * Explicit, tenant-scoped lineage from a scraper candidate to its reviewed lead.
 * Existing leads and scans remain valid without a row in this table.
 */
export const leadAcquisitionProvenance = pgTable("nextform_lead_acquisition_provenance", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  leadId: text("lead_id").notNull(),
  scanId: text("scan_id").notNull(),
  candidateId: text("candidate_id").notNull(),
  strategyId: text("strategy_id"),
  opportunityId: text("opportunity_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  uniqueIndex("nextform_lead_provenance_candidate_unique").on(table.userId, table.candidateId),
  index("nextform_lead_provenance_lead_idx").on(table.userId, table.leadId),
  index("nextform_lead_provenance_opportunity_idx").on(table.userId, table.opportunityId),
  foreignKey({
    columns: [table.userId, table.leadId],
    foreignColumns: [leadInbox.userId, leadInbox.id],
    name: "nextform_lead_provenance_lead_owner_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.userId, table.scanId],
    foreignColumns: [businessScraperScans.userId, businessScraperScans.id],
    name: "nextform_lead_provenance_scan_owner_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.userId, table.candidateId],
    foreignColumns: [businessScraperCandidates.userId, businessScraperCandidates.id],
    name: "nextform_lead_provenance_candidate_owner_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.userId, table.strategyId],
    foreignColumns: [acquisitionStrategies.userId, acquisitionStrategies.id],
    name: "nextform_lead_provenance_strategy_owner_fk",
  }),
  foreignKey({
    columns: [table.userId, table.opportunityId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_lead_provenance_opportunity_owner_fk",
  }),
]);

export type LeadAcquisitionProvenance = typeof leadAcquisitionProvenance.$inferSelect;
