import { date, index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const documentAttachments = pgTable("nextform_documents", {
  userId: text("user_id").notNull(),
  id: text("id").notNull(),
  entityKind: text("entity_kind").notNull(),
  entityId: text("entity_id").notNull(),
  fileName: text("file_name").notNull(),
  category: text("category").notNull(),
  documentDate: date("document_date").notNull(),
  description: text("description").notNull().default(""),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  objectPath: text("object_path").notNull(),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  index("nextform_documents_owner_entity_idx").on(table.userId, table.entityKind, table.entityId),
  index("nextform_documents_owner_category_idx").on(table.userId, table.category),
  index("nextform_documents_page_idx").on(table.userId, table.status, table.createdAt),
]);

export type DocumentAttachment = typeof documentAttachments.$inferSelect;
