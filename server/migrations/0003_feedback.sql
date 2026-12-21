-- Clinician feedback on calculation results (opt-in from the calculator page).
-- Upgrade an existing database:  npx wrangler d1 execute retic-workup --remote --file=migrations/0003_feedback.sql
-- Fresh installs get the same table from schema.sql.
CREATE TABLE IF NOT EXISTS feedback (
  id                   TEXT PRIMARY KEY,          -- random 128-bit hex; shown to the sender as their reference
  received_at          TEXT NOT NULL,
  schema               TEXT NOT NULL,             -- 'retic-feedback/1'
  terms_version        TEXT NOT NULL,             -- feedback terms the sender accepted
  status               TEXT NOT NULL DEFAULT 'received',   -- received | deleted
  build_hash           TEXT,                      -- calculator fingerprint the sender used
  current_build        INTEGER NOT NULL,          -- 1 if build_hash equals CURRENT_BUILD_HASH at receipt
  app_version          TEXT, engine_version TEXT, thresholds_version TEXT,
  patient_group        TEXT NOT NULL,
  values_json          TEXT NOT NULL,             -- conventional units
  lab_ranges_json      TEXT NOT NULL,             -- ranges entered by the sender ([lo, hi], null = not entered)
  options_json         TEXT NOT NULL,
  analyzer             TEXT,
  client_pattern_id    TEXT, client_result_json TEXT,
  server_pattern_id    TEXT, server_result_json TEXT,      -- re-calculated by the Worker with the current engine
  server_agrees        INTEGER,                   -- 1 if client and server pattern ids match
  agree                INTEGER NOT NULL,          -- clinician agrees with the tool (1) or not (0)
  suggested_pattern_id TEXT, final_diagnosis TEXT, confirmed_by TEXT, comment TEXT,
  reviewer_role        TEXT, reviewer_country TEXT,
  contact_email        TEXT,                      -- optional, follow-up only; never exported unless asked
  ip_hash              TEXT,                      -- salted hash, cleared after 30 days by the daily job
  deleted_at           TEXT, deleted_by TEXT, delete_reason TEXT
);
CREATE INDEX IF NOT EXISTS feedback_received ON feedback (received_at);
CREATE INDEX IF NOT EXISTS feedback_pattern  ON feedback (server_pattern_id, agree);
CREATE INDEX IF NOT EXISTS feedback_ip       ON feedback (ip_hash, received_at);
