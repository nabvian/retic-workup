-- How the values reached the calculator (typed, or read from a report) and which values the clinician corrected.
-- Metadata only: never report text, file names or source lines.
--   npx wrangler d1 execute retic-workup --remote --file=migrations/0004_feedback_input.sql
ALTER TABLE feedback ADD COLUMN input_json TEXT;
