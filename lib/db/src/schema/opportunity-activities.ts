import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import { date, foreignKey, index, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { workRecords } from "./workspace";

export const opportunityActivities = pgTable("nextform_opportunity_activities", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  opportunityId: text("opportunity_id").notNull(),
  idempotencyKey: text("idempotency_key"),
  type: text("type").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  status: text("status").notNull().default("open"),
  priority: text("priority").notNull().default("normal"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  foreignKey({
    columns: [table.userId, table.opportunityId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_opportunity_activities_record_fk",
  }).onDelete("cascade"),
  index("nextform_opportunity_activities_due_idx").on(table.userId, table.status, table.dueDate),
  index("nextform_opportunity_activities_opportunity_idx").on(table.userId, table.opportunityId, table.updatedAt),
  index("nextform_opportunity_activities_page_idx").on(table.userId, table.dueDate, table.createdAt),
  uniqueIndex("nextform_opportunity_activities_idempotency_idx")
    .on(table.userId, table.idempotencyKey)
    .where(sql`${table.idempotencyKey} is not null`),
]);

export const insertOpportunityActivitySchema = createInsertSchema(opportunityActivities)
  .omit({ createdAt: true, updatedAt: true, completedAt: true });
export type InsertOpportunityActivity = z.infer<typeof insertOpportunityActivitySchema>;
export type OpportunityActivity = typeof opportunityActivities.$inferSelect;
