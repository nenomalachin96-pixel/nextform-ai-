-- Additive migration. Apply only to the reviewed target database after backup.
-- Existing prompt records and their revisions are not modified.
BEGIN;
CREATE TABLE nextform_prompt_test_runs (
  user_id text NOT NULL,
  id text NOT NULL,
  prompt_id text NOT NULL,
  record_version text NOT NULL,
  request_hash text NOT NULL,
  prompt_title text NOT NULL,
  prompt_content text NOT NULL,
  message text NOT NULL,
  history jsonb NOT NULL,
  requested_model text NOT NULL,
  provider_mode text NOT NULL,
  max_tokens integer NOT NULL,
  status text NOT NULL,
  content text,
  input_tokens integer,
  output_tokens integer,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT nextform_prompt_test_runs_user_id_id_pk PRIMARY KEY (user_id, id),
  CONSTRAINT nextform_prompt_tests_record_fk FOREIGN KEY (user_id, prompt_id)
    REFERENCES nextform_records (user_id, id) ON DELETE CASCADE
);
CREATE INDEX nextform_prompt_tests_history_idx
  ON nextform_prompt_test_runs (user_id, prompt_id, created_at, id);
COMMIT;
