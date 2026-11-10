import { foreignKey, index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { workRecords } from "./workspace";
import { leadInbox } from "./lead-inbox";

export const agentChats = pgTable("nextform_agent_chats", {
  userId: text("user_id").notNull(),
  agentId: text("agent_id").notNull(),
  opportunityId: text("opportunity_id"),
  provider: text("provider").notNull().default("openai"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  activeUntil: timestamp("active_until", { withTimezone: true }),
}, (t) => [
  primaryKey({ columns: [t.userId, t.agentId] }),
  foreignKey({
    columns: [t.userId, t.agentId],
    foreignColumns: [workRecords.userId, workRecords.id],
    name: "nextform_agent_chats_agent_fk",
  }).onDelete("cascade"),
]);

export const agentChatMessages = pgTable("nextform_agent_chat_messages", {
  userId: text("user_id").notNull(),
  agentId: text("agent_id").notNull(),
  id: text("id").notNull(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  leadId: text("lead_id"),
  opportunityId: text("opportunity_id"),
  clientId: text("client_id"),
  status: text("status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.agentId, t.id] }),
  foreignKey({
    columns: [t.userId, t.agentId],
    foreignColumns: [agentChats.userId, agentChats.agentId],
    name: "nextform_agent_chat_messages_chat_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [t.userId, t.leadId],
    foreignColumns: [leadInbox.userId, leadInbox.id],
    name: "nextform_agent_chat_messages_lead_fk",
  }).onDelete("cascade"),
  index("nextform_agent_chat_messages_order_idx").on(t.userId, t.agentId, t.createdAt, t.id),
]);
