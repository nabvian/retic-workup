-- Upgrade an EXISTING database created with the original schema.sql. Fresh installs use schema.sql only.
-- Run once:  npx wrangler d1 execute reticulocyte-cds --remote --file=migrations/0002_signoff_controls.sql
ALTER TABLE submissions ADD COLUMN council_code TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN council_recognised INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN name_norm TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN identity_status TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE submissions ADD COLUMN identity_method TEXT;
ALTER TABLE submissions ADD COLUMN identity_contact_hint TEXT;
ALTER TABLE submissions ADD COLUMN identity_source_url TEXT;
ALTER TABLE submissions ADD COLUMN identity_token_hash TEXT;
ALTER TABLE submissions ADD COLUMN identity_token_expires TEXT;
ALTER TABLE submissions ADD COLUMN identity_sent_at TEXT;
ALTER TABLE submissions ADD COLUMN identity_sends INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN identity_verified_at TEXT;
ALTER TABLE submissions ADD COLUMN reject_reason TEXT;
-- Existing rows get a LEGACY council code; already-approved rows stay published (shown as "legacy" verification)
-- until you re-check or revoke them.
UPDATE submissions SET council_code = 'LEGACY:' || upper(replace(council, ' ', '')) WHERE council_code = '';
DROP INDEX IF EXISTS ux_live_submission;
CREATE UNIQUE INDEX IF NOT EXISTS ux_live_submission_code
  ON submissions (council_code, reg_norm, ruleset_hash)
  WHERE status IN ('pending_email','pending_review','approved');
CREATE INDEX IF NOT EXISTS ix_sub_identity_token ON submissions (identity_token_hash);
CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
