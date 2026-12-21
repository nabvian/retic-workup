-- Reticulocyte & Anemia Workup — sign-off registry and feedback — Cloudflare D1 schema (fresh install)
CREATE TABLE IF NOT EXISTS submissions (
  id              TEXT PRIMARY KEY,            -- random 128-bit hex, acts as the submitter's private token
  created_at      TEXT NOT NULL,
  name            TEXT NOT NULL,
  degree          TEXT,
  council         TEXT NOT NULL,               -- as typed by the submitter
  council_code    TEXT NOT NULL,               -- canonical code (e.g. IN-NMC, UK-GMC, IN-MMC); 'OTHER:...' if unrecognised
  council_recognised INTEGER NOT NULL DEFAULT 0,
  reg_no          TEXT NOT NULL,
  reg_norm        TEXT NOT NULL,               -- upper-case alphanumerics only, for duplicate detection
  name_norm       TEXT NOT NULL DEFAULT '',    -- for the possible-duplicate-person flag (never published)
  institution     TEXT NOT NULL,
  country         TEXT NOT NULL,
  email           TEXT NOT NULL,               -- never published
  email_hash      TEXT NOT NULL,
  email_domain    TEXT NOT NULL,
  verdict         TEXT NOT NULL CHECK (verdict IN ('approve','approve_with_comments','not_approved')),
  comments        TEXT,
  ruleset_hash    TEXT NOT NULL,
  tool_version    TEXT NOT NULL,
  ip_hash         TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending_email','pending_review','approved','rejected','revoked')),
  otp_hash        TEXT,
  otp_salt        TEXT,
  otp_expires     TEXT,
  otp_attempts    INTEGER NOT NULL DEFAULT 0,
  otp_sends       INTEGER NOT NULL DEFAULT 0,
  otp_last_sent   TEXT,
  email_verified_at TEXT,
  -- Independent identity confirmation (required before approval)
  identity_status TEXT NOT NULL DEFAULT 'unverified' CHECK (identity_status IN ('unverified','pending','verified','disputed')),
  identity_method TEXT CHECK (identity_method IS NULL OR identity_method IN ('independent_email','published_institutional_email','phone_callback')),
  identity_contact_hint TEXT,                  -- masked contact, admin view only
  identity_source_url TEXT,                    -- public page where the admin found the contact
  identity_token_hash TEXT,
  identity_token_expires TEXT,
  identity_sent_at TEXT,
  identity_sends  INTEGER NOT NULL DEFAULT 0,
  identity_verified_at TEXT,
  reviewed_by     TEXT,
  reviewed_at     TEXT,
  review_note     TEXT,
  reject_reason   TEXT                         -- category; published in aggregate
);
-- One live submission per council registration per build (rejected/revoked rows do not block a fresh attempt)
CREATE UNIQUE INDEX IF NOT EXISTS ux_live_submission_code
  ON submissions (council_code, reg_norm, ruleset_hash)
  WHERE status IN ('pending_email','pending_review','approved');
CREATE INDEX IF NOT EXISTS ix_sub_status ON submissions (status);
CREATE INDEX IF NOT EXISTS ix_sub_ip ON submissions (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS ix_sub_email ON submissions (email_hash, created_at);
CREATE INDEX IF NOT EXISTS ix_sub_identity_token ON submissions (identity_token_hash);

-- Append-only audit log with a hash chain (each row commits to the previous row)
CREATE TABLE IF NOT EXISTS audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ts            TEXT NOT NULL,
  actor         TEXT NOT NULL,
  action        TEXT NOT NULL,
  submission_id TEXT,
  detail        TEXT,
  prev_hash     TEXT NOT NULL,
  hash          TEXT NOT NULL
);
-- The application can only append. Anyone with direct database access could drop these triggers,
-- which is why the chain head is also anchored in GitHub every day (.github/workflows/anchor.yml).
CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

-- The currently published, signed registry
CREATE TABLE IF NOT EXISTS registry_snapshot (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  seq         INTEGER NOT NULL,
  payload     TEXT NOT NULL,
  signature   TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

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
  deleted_at           TEXT, deleted_by TEXT, delete_reason TEXT,
  input_json           TEXT                       -- input method + corrected values (metadata only)
);
CREATE INDEX IF NOT EXISTS feedback_received ON feedback (received_at);
CREATE INDEX IF NOT EXISTS feedback_pattern  ON feedback (server_pattern_id, agree);
CREATE INDEX IF NOT EXISTS feedback_ip       ON feedback (ip_hash, received_at);
