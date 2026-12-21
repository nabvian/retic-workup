-- Reticulocyte CDS sign-off registry — Cloudflare D1 schema
CREATE TABLE IF NOT EXISTS submissions (
  id              TEXT PRIMARY KEY,            -- random 128-bit hex, acts as the submitter's private token
  created_at      TEXT NOT NULL,
  name            TEXT NOT NULL,
  degree          TEXT,
  council         TEXT NOT NULL,
  reg_no          TEXT NOT NULL,
  reg_norm        TEXT NOT NULL,               -- upper-case alphanumerics only, for duplicate detection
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
  reviewed_by     TEXT,
  reviewed_at     TEXT,
  review_note     TEXT
);
-- One live submission per person per build (rejected/revoked rows do not block a fresh attempt)
CREATE UNIQUE INDEX IF NOT EXISTS ux_live_submission
  ON submissions (lower(council), reg_norm, ruleset_hash)
  WHERE status IN ('pending_email','pending_review','approved');
CREATE INDEX IF NOT EXISTS ix_sub_status ON submissions (status);
CREATE INDEX IF NOT EXISTS ix_sub_ip ON submissions (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS ix_sub_email ON submissions (email_hash, created_at);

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

-- The currently published, signed registry
CREATE TABLE IF NOT EXISTS registry_snapshot (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  seq         INTEGER NOT NULL,
  payload     TEXT NOT NULL,
  signature   TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
