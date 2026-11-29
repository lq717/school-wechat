BEGIN;
ALTER TABLE fitness.accounts ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
ALTER TABLE fitness.report_items
  ADD COLUMN review_score numeric(5,1) CHECK (review_score BETWEEN 0 AND 100),
  ADD COLUMN review_bonus numeric(4,1) CHECK (review_bonus BETWEEN 0 AND 10),
  ADD COLUMN review_reason text,
  ADD CONSTRAINT report_items_review_check CHECK (
    (review_score IS NULL AND review_bonus IS NULL AND review_reason IS NULL) OR
    (review_score IS NOT NULL AND review_bonus IS NOT NULL AND review_reason IS NOT NULL
     AND length(btrim(review_reason)) BETWEEN 1 AND 500 AND status='measured'
     AND item_code NOT IN ('height','weight')
     AND (review_bonus=0 OR item_code IN ('pullup','situp','run800','run1000')))
  );
CREATE TABLE fitness.report_revisions (
  id uuid PRIMARY KEY,
  report_id uuid NOT NULL REFERENCES fitness.fitness_reports(id),
  actor_id uuid NOT NULL REFERENCES fitness.accounts(id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  before_report jsonb NOT NULL CHECK (jsonb_typeof(before_report)='object'),
  after_report jsonb NOT NULL CHECK (jsonb_typeof(after_report)='object'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX report_revisions_history_idx ON fitness.report_revisions(report_id,occurred_at DESC);
CREATE INDEX import_jobs_expired_preview_idx ON fitness.import_jobs(expires_at) WHERE state <> 'committed';
INSERT INTO fitness.schema_migrations(version) VALUES ('0004_backend_completion');
COMMIT;
