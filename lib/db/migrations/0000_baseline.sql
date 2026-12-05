CREATE TABLE "nextform_records" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_records_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"language" text DEFAULT 'it' NOT NULL,
	"model" text DEFAULT 'gpt-4o-mini' NOT NULL,
	"max_tokens" integer DEFAULT 1024 NOT NULL,
	"max_monthly_tokens" integer DEFAULT 250000 NOT NULL,
	"last_test" text DEFAULT 'never' NOT NULL,
	"last_test_error" text
);
--> statement-breakpoint
CREATE TABLE "nextform_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"reserved_tokens" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_prompt_test_runs" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"prompt_id" text NOT NULL,
	"record_version" text NOT NULL,
	"request_hash" text NOT NULL,
	"prompt_title" text NOT NULL,
	"prompt_content" text NOT NULL,
	"message" text NOT NULL,
	"history" jsonb NOT NULL,
	"requested_model" text NOT NULL,
	"provider_mode" text NOT NULL,
	"max_tokens" integer NOT NULL,
	"status" text NOT NULL,
	"content" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "nextform_prompt_test_runs_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_agent_chat_messages" (
	"user_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"id" text NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"lead_id" text,
	"opportunity_id" text,
	"client_id" text,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_agent_chat_messages_user_id_agent_id_id_pk" PRIMARY KEY("user_id","agent_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_agent_chats" (
	"user_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"opportunity_id" text,
	"provider" text DEFAULT 'openai' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"active_until" timestamp with time zone,
	CONSTRAINT "nextform_agent_chats_user_id_agent_id_pk" PRIMARY KEY("user_id","agent_id")
);
--> statement-breakpoint
CREATE TABLE "nextform_opportunity_stage_history" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"opportunity_id" text NOT NULL,
	"from_stage" text,
	"to_stage" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_opportunity_stage_history_user_id_id_pk" PRIMARY KEY("id","user_id")
);
--> statement-breakpoint
CREATE TABLE "nextform_opportunity_activities" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"opportunity_id" text NOT NULL,
	"idempotency_key" text,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"due_date" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "nextform_opportunity_activities_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_social_accounts" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"platform" text NOT NULL,
	"external_account_id" text NOT NULL,
	"account_name" text NOT NULL,
	"account_type" text,
	"status" text NOT NULL,
	"access_token_ciphertext" text,
	"access_token_iv" text,
	"access_token_tag" text,
	"token_expires_at" timestamp with time zone,
	"token_last_refreshed_at" timestamp with time zone,
	"connected_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_social_accounts_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_social_connection_states" (
	"user_id" text NOT NULL,
	"platform" text NOT NULL,
	"status" text NOT NULL,
	"last_error" text,
	"connected_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"token_expires_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_social_connection_states_user_id_platform_pk" PRIMARY KEY("user_id","platform")
);
--> statement-breakpoint
CREATE TABLE "nextform_social_oauth_states" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"platform" text NOT NULL,
	"state_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "nextform_social_oauth_states_user_id_id_pk" PRIMARY KEY("id","user_id")
);
--> statement-breakpoint
CREATE TABLE "nextform_social_queue" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"draft_id" text NOT NULL,
	"platform" text NOT NULL,
	"account_id" text,
	"status" text NOT NULL,
	"scheduled_at" timestamp with time zone,
	"external_post_id" text,
	"published_at" timestamp with time zone,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_social_queue_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_auth_password_reset_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_auth_rate_limits" (
	"key_hash" text PRIMARY KEY NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"blocked_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_auth_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_auth_users" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_documents" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"file_name" text NOT NULL,
	"category" text NOT NULL,
	"document_date" date NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"mime_type" text NOT NULL,
	"file_size" integer NOT NULL,
	"object_path" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_documents_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_agent_instruction_versions" (
	"user_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"context" text DEFAULT '' NOT NULL,
	"constraints" text DEFAULT '' NOT NULL,
	"output_schema" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_agent_instruction_versions_user_id_agent_id_version_pk" PRIMARY KEY("user_id","agent_id","version")
);
--> statement-breakpoint
CREATE TABLE "nextform_ai_diagnostic_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"run_id" text NOT NULL,
	"called_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_ai_diagnostic_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"test_type" text NOT NULL,
	"status" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"latency_ms" integer NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"fallback_used" boolean DEFAULT false NOT NULL,
	"tested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error_code" text,
	"key_status" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_api_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"request_window_started_at" timestamp with time zone,
	"request_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "nextform_api_webhooks" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"target_url" text NOT NULL,
	"event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"signing_secret_ciphertext" text NOT NULL,
	"signing_secret_iv" text NOT NULL,
	"signing_secret_tag" text NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_status" integer,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_api_webhooks_user_id_id_pk" PRIMARY KEY("id","user_id")
);
--> statement-breakpoint
CREATE TABLE "nextform_domain_events" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"event_type" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_domain_events_user_id_id_pk" PRIMARY KEY("id","user_id")
);
--> statement-breakpoint
CREATE TABLE "nextform_webhook_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"webhook_id" text NOT NULL,
	"event_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"response_status" integer,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_lead_inbox" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"source" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"name" text NOT NULL,
	"company_name" text,
	"email" text,
	"email_key" text,
	"phone" text,
	"phone_key" text,
	"username" text,
	"username_key" text,
	"business_dedupe_key" text,
	"source_url" text,
	"collected_at" timestamp with time zone,
	"sector" text,
	"location" text,
	"lead_score" integer,
	"original_message" text NOT NULL,
	"last_source" text NOT NULL,
	"last_message" text NOT NULL,
	"last_message_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"assigned_to" text,
	"client_id" text,
	"opportunity_id" text,
	"acquisition_strategy_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_lead_inbox_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_lead_inbox_messages" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"lead_id" text NOT NULL,
	"source" text NOT NULL,
	"message_reference" text,
	"received_at" timestamp with time zone NOT NULL,
	"original_message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	CONSTRAINT "nextform_lead_inbox_messages_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_website_lead_sources" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"origin" text NOT NULL,
	"privacy_notice" text NOT NULL,
	"privacy_notice_version" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"signing_secret_ciphertext" text,
	"signing_secret_iv" text,
	"signing_secret_tag" text,
	"request_window_started_at" timestamp with time zone,
	"request_count" integer DEFAULT 0 NOT NULL,
	"domain_verified_at" timestamp with time zone,
	"privacy_reviewed_at" timestamp with time zone,
	"signing_secret_installed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_website_lead_sources_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_website_lead_submission_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"source_id" text NOT NULL,
	"nonce_hash" text NOT NULL,
	"lead_id" text,
	"privacy_notice_version" text NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"spam" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_lead_acquisition_provenance" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"lead_id" text NOT NULL,
	"scan_id" text NOT NULL,
	"candidate_id" text NOT NULL,
	"strategy_id" text,
	"opportunity_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_lead_acquisition_provenance_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_acquisition_strategies" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"project_id" text,
	"title" text NOT NULL,
	"current_step" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_acquisition_strategies_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_business_scraper_audit" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"scan_id" text,
	"candidate_id" text,
	"action" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_business_scraper_audit_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_business_scraper_candidates" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"scan_id" text NOT NULL,
	"target_id" text NOT NULL,
	"business_name" text NOT NULL,
	"category" text,
	"location" text,
	"source_url" text NOT NULL,
	"source_provider" text DEFAULT 'authorized_url' NOT NULL,
	"external_id" text,
	"latitude" real,
	"longitude" real,
	"location_precision" text,
	"website" text,
	"phone" text,
	"email" text,
	"social_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"site_signals" jsonb NOT NULL,
	"rating" text,
	"review_count" integer,
	"lead_score" integer NOT NULL,
	"score_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"analysis" jsonb,
	"status" text DEFAULT 'review' NOT NULL,
	"imported_lead_id" text,
	"collected_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_business_scraper_candidates_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_business_scraper_provider_cache" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"payload" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_business_scraper_provider_limits" (
	"provider" text PRIMARY KEY NOT NULL,
	"next_allowed_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_business_scraper_scans" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"sector" text NOT NULL,
	"niche" text NOT NULL,
	"location" text NOT NULL,
	"acquisition_strategy_id" text,
	"provider" text DEFAULT 'authorized_urls' NOT NULL,
	"area_shape" text,
	"radius_meters" integer,
	"max_results" integer DEFAULT 10 NOT NULL,
	"language" text DEFAULT 'it' NOT NULL,
	"resolved_location" text,
	"location_precision" text,
	"coverage_note" text,
	"cache_hit" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"target_count" integer NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_business_scraper_scans_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_business_scraper_targets" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"scan_id" text NOT NULL,
	"source_url" text,
	"source_provider" text DEFAULT 'authorized_url' NOT NULL,
	"external_id" text,
	"latitude" real,
	"longitude" real,
	"location_precision" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"candidate_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_business_scraper_targets_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "nextform_integration_audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"action" text NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_integration_automation_rules" (
	"user_id" text NOT NULL,
	"rule_key" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"paused" boolean DEFAULT true NOT NULL,
	"require_confirmation" boolean DEFAULT true NOT NULL,
	"retry_limit" integer DEFAULT 2 NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_integration_automation_rules_user_id_rule_key_pk" PRIMARY KEY("user_id","rule_key")
);
--> statement-breakpoint
CREATE TABLE "nextform_integration_automation_runs" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"external_account_id" text,
	"rule_key" text NOT NULL,
	"provider" text NOT NULL,
	"external_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"status" text DEFAULT 'awaiting_confirmation' NOT NULL,
	"preview" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"payload_ciphertext" text NOT NULL,
	"payload_iv" text NOT NULL,
	"payload_tag" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"result_record_id" text,
	"last_error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_integration_automation_runs_id_user_id_pk" PRIMARY KEY("id","user_id")
);
--> statement-breakpoint
CREATE TABLE "nextform_integration_connections" (
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"status" text DEFAULT 'not_connected' NOT NULL,
	"external_account_id" text,
	"account_name" text,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"access_token_ciphertext" text,
	"access_token_iv" text,
	"access_token_tag" text,
	"refresh_token_ciphertext" text,
	"refresh_token_iv" text,
	"refresh_token_tag" text,
	"token_expires_at" timestamp with time zone,
	"connected_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"last_email_sync_at" timestamp with time zone,
	"last_email_manual_sync_at" timestamp with time zone,
	"email_sync_baseline_at" timestamp with time zone,
	"email_delta_cursor_ciphertext" text,
	"email_delta_cursor_iv" text,
	"email_delta_cursor_tag" text,
	"email_sync_lease_id" text,
	"email_sync_lease_until" timestamp with time zone,
	"email_sync_failure_count" integer DEFAULT 0 NOT NULL,
	"email_sync_retry_after_at" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_integration_connections_user_id_provider_pk" PRIMARY KEY("user_id","provider")
);
--> statement-breakpoint
CREATE TABLE "nextform_integration_oauth_states" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"state_hash" text NOT NULL,
	"verifier_ciphertext" text,
	"verifier_iv" text,
	"verifier_tag" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_integration_oauth_states_id_user_id_pk" PRIMARY KEY("id","user_id")
);
--> statement-breakpoint
CREATE TABLE "nextform_integration_capability_states" (
	"user_id" text NOT NULL,
	"capability" text NOT NULL,
	"status" text DEFAULT 'not_connected' NOT NULL,
	"last_error" text,
	"last_error_context" text,
	"last_error_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nextform_integration_capability_states_user_id_capability_pk" PRIMARY KEY("user_id","capability")
);
--> statement-breakpoint
CREATE TABLE "nextform_outlook_calendar_event_operations" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"external_account_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"payload_ciphertext" text NOT NULL,
	"payload_iv" text NOT NULL,
	"payload_tag" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"event_id" text,
	"last_error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_id" text,
	"lease_until" timestamp with time zone,
	"confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_test_data_audit" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"action" text NOT NULL,
	"status" text NOT NULL,
	"deleted_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"remaining_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nextform_test_data_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"namespace_user_id" text NOT NULL,
	"scope_token_hash" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"active_requests" integer DEFAULT 0 NOT NULL,
	"last_request_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"cleaned_at" timestamp with time zone,
	"cleanup_started_at" timestamp with time zone,
	"cleanup_attempts" integer DEFAULT 0 NOT NULL,
	"cleanup_error_code" text,
	"last_deleted_counts" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nextform_prompt_test_runs" ADD CONSTRAINT "nextform_prompt_tests_record_fk" FOREIGN KEY ("user_id","prompt_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_agent_chat_messages" ADD CONSTRAINT "nextform_agent_chat_messages_chat_fk" FOREIGN KEY ("user_id","agent_id") REFERENCES "public"."nextform_agent_chats"("user_id","agent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_agent_chat_messages" ADD CONSTRAINT "nextform_agent_chat_messages_lead_fk" FOREIGN KEY ("user_id","lead_id") REFERENCES "public"."nextform_lead_inbox"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_agent_chats" ADD CONSTRAINT "nextform_agent_chats_agent_fk" FOREIGN KEY ("user_id","agent_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_opportunity_stage_history" ADD CONSTRAINT "nextform_opportunity_stage_history_record_fk" FOREIGN KEY ("user_id","opportunity_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_opportunity_activities" ADD CONSTRAINT "nextform_opportunity_activities_record_fk" FOREIGN KEY ("user_id","opportunity_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_social_queue" ADD CONSTRAINT "nextform_social_queue_draft_fk" FOREIGN KEY ("user_id","draft_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_social_queue" ADD CONSTRAINT "nextform_social_queue_account_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "public"."nextform_social_accounts"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_auth_password_reset_tokens" ADD CONSTRAINT "nextform_auth_password_reset_tokens_user_id_nextform_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."nextform_auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_auth_sessions" ADD CONSTRAINT "nextform_auth_sessions_user_id_nextform_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."nextform_auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_agent_instruction_versions" ADD CONSTRAINT "nextform_agent_instruction_versions_agent_fk" FOREIGN KEY ("user_id","agent_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_webhook_deliveries" ADD CONSTRAINT "nextform_webhook_deliveries_webhook_fk" FOREIGN KEY ("webhook_id","user_id") REFERENCES "public"."nextform_api_webhooks"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_webhook_deliveries" ADD CONSTRAINT "nextform_webhook_deliveries_event_fk" FOREIGN KEY ("event_id","user_id") REFERENCES "public"."nextform_domain_events"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_inbox" ADD CONSTRAINT "nextform_lead_inbox_client_fk" FOREIGN KEY ("user_id","client_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_inbox" ADD CONSTRAINT "nextform_lead_inbox_opportunity_fk" FOREIGN KEY ("user_id","opportunity_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_inbox" ADD CONSTRAINT "nextform_lead_inbox_acquisition_strategy_fk" FOREIGN KEY ("user_id","acquisition_strategy_id") REFERENCES "public"."nextform_acquisition_strategies"("user_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_inbox_messages" ADD CONSTRAINT "nextform_lead_inbox_messages_lead_fk" FOREIGN KEY ("user_id","lead_id") REFERENCES "public"."nextform_lead_inbox"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_website_lead_submission_receipts" ADD CONSTRAINT "nextform_website_lead_receipt_source_fk" FOREIGN KEY ("user_id","source_id") REFERENCES "public"."nextform_website_lead_sources"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_acquisition_provenance" ADD CONSTRAINT "nextform_lead_provenance_lead_owner_fk" FOREIGN KEY ("user_id","lead_id") REFERENCES "public"."nextform_lead_inbox"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_acquisition_provenance" ADD CONSTRAINT "nextform_lead_provenance_scan_owner_fk" FOREIGN KEY ("user_id","scan_id") REFERENCES "public"."nextform_business_scraper_scans"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_acquisition_provenance" ADD CONSTRAINT "nextform_lead_provenance_candidate_owner_fk" FOREIGN KEY ("user_id","candidate_id") REFERENCES "public"."nextform_business_scraper_candidates"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_acquisition_provenance" ADD CONSTRAINT "nextform_lead_provenance_strategy_owner_fk" FOREIGN KEY ("user_id","strategy_id") REFERENCES "public"."nextform_acquisition_strategies"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_lead_acquisition_provenance" ADD CONSTRAINT "nextform_lead_provenance_opportunity_owner_fk" FOREIGN KEY ("user_id","opportunity_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_acquisition_strategies" ADD CONSTRAINT "nextform_acquisition_strategies_project_owner_fk" FOREIGN KEY ("user_id","project_id") REFERENCES "public"."nextform_records"("user_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_business_scraper_candidates" ADD CONSTRAINT "nextform_business_candidates_scan_owner_fk" FOREIGN KEY ("user_id","scan_id") REFERENCES "public"."nextform_business_scraper_scans"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_business_scraper_candidates" ADD CONSTRAINT "nextform_business_candidates_target_owner_fk" FOREIGN KEY ("user_id","target_id") REFERENCES "public"."nextform_business_scraper_targets"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_business_scraper_scans" ADD CONSTRAINT "nextform_business_scans_strategy_owner_fk" FOREIGN KEY ("user_id","acquisition_strategy_id") REFERENCES "public"."nextform_acquisition_strategies"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_business_scraper_targets" ADD CONSTRAINT "nextform_business_targets_scan_owner_fk" FOREIGN KEY ("user_id","scan_id") REFERENCES "public"."nextform_business_scraper_scans"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_test_data_audit" ADD CONSTRAINT "nextform_test_data_audit_owner_user_id_nextform_auth_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."nextform_auth_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nextform_test_data_sessions" ADD CONSTRAINT "nextform_test_data_sessions_owner_user_id_nextform_auth_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."nextform_auth_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "nextform_records_owner_kind_updated_idx" ON "nextform_records" USING btree ("user_id","kind","updated_at");--> statement-breakpoint
CREATE INDEX "nextform_prompt_tests_history_idx" ON "nextform_prompt_test_runs" USING btree ("user_id","prompt_id","created_at","id");--> statement-breakpoint
CREATE INDEX "nextform_agent_chat_messages_order_idx" ON "nextform_agent_chat_messages" USING btree ("user_id","agent_id","created_at","id");--> statement-breakpoint
CREATE INDEX "nextform_opportunity_stage_history_lookup_idx" ON "nextform_opportunity_stage_history" USING btree ("user_id","opportunity_id","changed_at");--> statement-breakpoint
CREATE INDEX "nextform_opportunity_activities_due_idx" ON "nextform_opportunity_activities" USING btree ("user_id","status","due_date");--> statement-breakpoint
CREATE INDEX "nextform_opportunity_activities_opportunity_idx" ON "nextform_opportunity_activities" USING btree ("user_id","opportunity_id","updated_at");--> statement-breakpoint
CREATE INDEX "nextform_opportunity_activities_page_idx" ON "nextform_opportunity_activities" USING btree ("user_id","due_date","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_opportunity_activities_idempotency_idx" ON "nextform_opportunity_activities" USING btree ("user_id","idempotency_key") WHERE "nextform_opportunity_activities"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_social_accounts_external_idx" ON "nextform_social_accounts" USING btree ("user_id","platform","external_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_social_oauth_state_hash_idx" ON "nextform_social_oauth_states" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "nextform_social_oauth_expiry_idx" ON "nextform_social_oauth_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "nextform_social_queue_schedule_idx" ON "nextform_social_queue" USING btree ("user_id","scheduled_at","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_auth_reset_token_hash_idx" ON "nextform_auth_password_reset_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "nextform_auth_reset_user_idx" ON "nextform_auth_password_reset_tokens" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE INDEX "nextform_auth_rate_limits_updated_idx" ON "nextform_auth_rate_limits" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_auth_sessions_token_hash_idx" ON "nextform_auth_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "nextform_auth_sessions_user_idx" ON "nextform_auth_sessions" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_auth_users_email_idx" ON "nextform_auth_users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "nextform_documents_owner_entity_idx" ON "nextform_documents" USING btree ("user_id","entity_kind","entity_id");--> statement-breakpoint
CREATE INDEX "nextform_documents_owner_category_idx" ON "nextform_documents" USING btree ("user_id","category");--> statement-breakpoint
CREATE INDEX "nextform_documents_page_idx" ON "nextform_documents" USING btree ("user_id","status","created_at");--> statement-breakpoint
CREATE INDEX "nextform_agent_instruction_versions_history_idx" ON "nextform_agent_instruction_versions" USING btree ("user_id","agent_id","created_at");--> statement-breakpoint
CREATE INDEX "nextform_ai_diagnostic_calls_owner_time_idx" ON "nextform_ai_diagnostic_calls" USING btree ("user_id","called_at");--> statement-breakpoint
CREATE INDEX "nextform_ai_diagnostic_calls_run_idx" ON "nextform_ai_diagnostic_calls" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "nextform_ai_diagnostic_runs_owner_time_idx" ON "nextform_ai_diagnostic_runs" USING btree ("user_id","tested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_api_keys_hash_idx" ON "nextform_api_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "nextform_api_keys_user_idx" ON "nextform_api_keys" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_api_webhooks_id_idx" ON "nextform_api_webhooks" USING btree ("id");--> statement-breakpoint
CREATE INDEX "nextform_api_webhooks_user_idx" ON "nextform_api_webhooks" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_domain_events_id_idx" ON "nextform_domain_events" USING btree ("id");--> statement-breakpoint
CREATE INDEX "nextform_domain_events_user_created_idx" ON "nextform_domain_events" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "nextform_domain_events_user_type_idx" ON "nextform_domain_events" USING btree ("user_id","event_type","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_webhook_delivery_event_idx" ON "nextform_webhook_deliveries" USING btree ("webhook_id","event_id");--> statement-breakpoint
CREATE INDEX "nextform_webhook_delivery_queue_idx" ON "nextform_webhook_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_lead_inbox_email_key_idx" ON "nextform_lead_inbox" USING btree ("user_id","email_key") WHERE "nextform_lead_inbox"."email_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_lead_inbox_phone_key_idx" ON "nextform_lead_inbox" USING btree ("user_id","phone_key") WHERE "nextform_lead_inbox"."phone_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_lead_inbox_username_key_idx" ON "nextform_lead_inbox" USING btree ("user_id","username_key") WHERE "nextform_lead_inbox"."username_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_lead_inbox_business_dedupe_idx" ON "nextform_lead_inbox" USING btree ("user_id","business_dedupe_key") WHERE "nextform_lead_inbox"."business_dedupe_key" is not null;--> statement-breakpoint
CREATE INDEX "nextform_lead_inbox_status_date_idx" ON "nextform_lead_inbox" USING btree ("user_id","status","last_message_at");--> statement-breakpoint
CREATE INDEX "nextform_lead_inbox_page_idx" ON "nextform_lead_inbox" USING btree ("user_id","last_message_at");--> statement-breakpoint
CREATE INDEX "nextform_lead_inbox_messages_thread_idx" ON "nextform_lead_inbox_messages" USING btree ("user_id","lead_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_lead_inbox_messages_external_unique" ON "nextform_lead_inbox_messages" USING btree ("user_id","source","message_reference") WHERE "nextform_lead_inbox_messages"."message_reference" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_website_lead_source_id_idx" ON "nextform_website_lead_sources" USING btree ("id");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_website_lead_source_origin_idx" ON "nextform_website_lead_sources" USING btree ("user_id","origin");--> statement-breakpoint
CREATE INDEX "nextform_website_lead_source_user_idx" ON "nextform_website_lead_sources" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_website_lead_receipt_replay_idx" ON "nextform_website_lead_submission_receipts" USING btree ("source_id","nonce_hash");--> statement-breakpoint
CREATE INDEX "nextform_website_lead_receipt_user_idx" ON "nextform_website_lead_submission_receipts" USING btree ("user_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_lead_provenance_candidate_unique" ON "nextform_lead_acquisition_provenance" USING btree ("user_id","candidate_id");--> statement-breakpoint
CREATE INDEX "nextform_lead_provenance_lead_idx" ON "nextform_lead_acquisition_provenance" USING btree ("user_id","lead_id");--> statement-breakpoint
CREATE INDEX "nextform_lead_provenance_opportunity_idx" ON "nextform_lead_acquisition_provenance" USING btree ("user_id","opportunity_id");--> statement-breakpoint
CREATE INDEX "nextform_acquisition_strategies_user_updated_idx" ON "nextform_acquisition_strategies" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "nextform_business_audit_user_created_idx" ON "nextform_business_scraper_audit" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "nextform_business_candidates_scan_created_idx" ON "nextform_business_scraper_candidates" USING btree ("user_id","scan_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_business_candidates_external_unique" ON "nextform_business_scraper_candidates" USING btree ("user_id","source_provider","external_id") WHERE "nextform_business_scraper_candidates"."external_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "nextform_business_provider_cache_expiry_idx" ON "nextform_business_scraper_provider_cache" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "nextform_business_scans_user_created_idx" ON "nextform_business_scraper_scans" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "nextform_business_scans_user_status_idx" ON "nextform_business_scraper_scans" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "nextform_business_targets_scan_status_idx" ON "nextform_business_scraper_targets" USING btree ("user_id","scan_id","status");--> statement-breakpoint
CREATE INDEX "nextform_integration_audit_user_time_idx" ON "nextform_integration_audit_logs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "nextform_integration_audit_provider_time_idx" ON "nextform_integration_audit_logs" USING btree ("user_id","provider","created_at");--> statement-breakpoint
CREATE INDEX "nextform_integration_rules_enabled_idx" ON "nextform_integration_automation_rules" USING btree ("user_id","enabled","paused");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_integration_automation_dedupe_idx" ON "nextform_integration_automation_runs" USING btree ("user_id","provider","rule_key","external_account_id","external_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_integration_automation_legacy_dedupe_idx" ON "nextform_integration_automation_runs" USING btree ("user_id","provider","rule_key","external_event_id") WHERE "nextform_integration_automation_runs"."external_account_id" is null;--> statement-breakpoint
CREATE INDEX "nextform_integration_automation_queue_idx" ON "nextform_integration_automation_runs" USING btree ("user_id","status","received_at");--> statement-breakpoint
CREATE INDEX "nextform_integration_connections_status_idx" ON "nextform_integration_connections" USING btree ("provider","status","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_integration_oauth_state_hash_idx" ON "nextform_integration_oauth_states" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "nextform_integration_oauth_expiry_idx" ON "nextform_integration_oauth_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "nextform_integration_capability_status_idx" ON "nextform_integration_capability_states" USING btree ("user_id","status","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_calendar_event_operation_dedupe_idx" ON "nextform_outlook_calendar_event_operations" USING btree ("user_id","external_account_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "nextform_calendar_event_operation_user_time_idx" ON "nextform_outlook_calendar_event_operations" USING btree ("user_id","external_account_id","updated_at");--> statement-breakpoint
CREATE INDEX "nextform_calendar_event_operation_lease_idx" ON "nextform_outlook_calendar_event_operations" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "nextform_test_data_audit_owner_idx" ON "nextform_test_data_audit" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "nextform_test_data_audit_session_idx" ON "nextform_test_data_audit" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nextform_test_data_namespace_idx" ON "nextform_test_data_sessions" USING btree ("namespace_user_id");--> statement-breakpoint
CREATE INDEX "nextform_test_data_owner_expiry_idx" ON "nextform_test_data_sessions" USING btree ("owner_user_id","status","expires_at");