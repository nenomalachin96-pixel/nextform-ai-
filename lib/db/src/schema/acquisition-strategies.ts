import { createInsertSchema } from "drizzle-zod";
import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { workRecords } from "./workspace";

export const acquisitionStrategies = pgTable("nextform_acquisition_strategies", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  projectId: text("project_id"),
  title: text("title").notNull(),
  currentStep: integer("current_step").notNull().default(1),
  status: text("status").notNull().default("draft"),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  foreignKey({
    columns: [table.userId, table.projectId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_acquisition_strategies_project_owner_fk",
  }).onDelete("restrict"),
  index("nextform_acquisition_strategies_user_updated_idx").on(table.userId, table.updatedAt),
]);

export const insertAcquisitionStrategySchema = createInsertSchema(acquisitionStrategies);
export type InsertAcquisitionStrategy = typeof acquisitionStrategies.$inferInsert;
export type AcquisitionStrategyRow = typeof acquisitionStrategies.$inferSelect;
