BEGIN;
ALTER TABLE fitness.feedback ADD COLUMN read_by uuid[] NOT NULL DEFAULT '{}';
INSERT INTO fitness.schema_migrations(version) VALUES('0012_feedback_reads');
COMMIT;
