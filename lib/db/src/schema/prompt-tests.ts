import { foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { workRecords } from './workspace';

export const promptTestRuns = pgTable('nextform_prompt_test_runs', {
  userId: text('user_id').notNull(),
  id: text('id').notNull(),
  promptId: text('prompt_id').notNull(),
  recordVersion: text('record_version').notNull(),
  requestHash: text('request_hash').notNull(),
  promptTitle: text('prompt_title').notNull(),
  promptContent: text('prompt_content').notNull(),
  message: text('message').notNull(),
  history: jsonb('history').$type<Array<{ role: 'user' | 'assistant'; content: string }>>().notNull(),
  requestedModel: text('requested_model').notNull(),
  providerMode: text('provider_mode').notNull(),
  maxTokens: integer('max_tokens').notNull(),
  status: text('status').$type<'pending' | 'success' | 'error'>().notNull(),
  content: text('content'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  errorCode: text('error_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, t => [
  primaryKey({ columns: [t.userId, t.id] }),
  foreignKey({ columns: [t.userId, t.promptId], foreignColumns: [workRecords.userId, workRecords.id], name: 'nextform_prompt_tests_record_fk' }).onDelete('cascade'),
  index('nextform_prompt_tests_history_idx').on(t.userId, t.promptId, t.createdAt, t.id),
]);
