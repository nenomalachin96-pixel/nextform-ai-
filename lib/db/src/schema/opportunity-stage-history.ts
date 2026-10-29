import { foreignKey, index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { workRecords } from "./workspace";

export const opportunityStageHistory = pgTable("nextform_opportunity_stage_history", {
  id: text("id").notNull(),
  userId: text("user_id").notNull(),
  opportunityId: text("opportunity_id").notNull(),
  fromStage: text("from_stage"),
  toStage: text("to_stage").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({
    columns: [table.id, table.userId],
    name: "nextform_opportunity_stage_history_user_id_id_pk",
  }),
  foreignKey({
    columns: [table.userId, table.opportunityId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_opportunity_stage_history_record_fk",
  }).onDelete("cascade"),
  index("nextform_opportunity_stage_history_lookup_idx").on(table.userId, table.opportunityId, table.changedAt),
]);

export const insertOpportunityStageHistorySchema = createInsertSchema(opportunityStageHistory).omit({ changedAt: true });
export type NewOpportunityStageHistory = z.infer<typeof insertOpportunityStageHistorySchema>;
export type OpportunityStageHistory = typeof opportunityStageHistory.$inferSelect;
