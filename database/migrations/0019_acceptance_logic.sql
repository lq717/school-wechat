BEGIN;
ALTER TABLE fitness.test_rounds ADD COLUMN exempt_open_at timestamptz, ADD COLUMN exempt_close_at timestamptz, ADD COLUMN exempt_review_until timestamptz, ADD COLUMN exempt_window_version integer NOT NULL DEFAULT 1;
ALTER TABLE fitness.test_rounds ADD CONSTRAINT exempt_window_order CHECK((exempt_open_at IS NULL AND exempt_close_at IS NULL AND exempt_review_until IS NULL) OR (exempt_open_at IS NOT NULL AND exempt_close_at>exempt_open_at AND exempt_review_until>=exempt_close_at));
CREATE TABLE fitness.alert_followups(id uuid PRIMARY KEY,alert_id uuid NOT NULL REFERENCES fitness.health_alerts(id),actor_id uuid NOT NULL REFERENCES fitness.accounts(id),status text NOT NULL CHECK(status IN ('processing','resolved')),note text NOT NULL CHECK(length(note) BETWEEN 2 AND 2000),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX alert_followups_page ON fitness.alert_followups(alert_id,created_at DESC,id);
CREATE TABLE fitness.advice_week_logs(student_id uuid NOT NULL REFERENCES fitness.students(id),job_id uuid NOT NULL REFERENCES fitness.advice_jobs(id),week integer NOT NULL CHECK(week BETWEEN 1 AND 52),completed boolean NOT NULL,note text NOT NULL DEFAULT '' CHECK(length(note)<=1000),version integer NOT NULL DEFAULT 1,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(student_id,job_id,week));
ALTER TABLE fitness.alert_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitness.advice_week_logs ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
 GRANT SELECT,INSERT ON fitness.alert_followups TO fitness_runtime;
 GRANT SELECT,INSERT,UPDATE ON fitness.advice_week_logs TO fitness_runtime;
 CREATE POLICY alert_followups_runtime ON fitness.alert_followups TO fitness_runtime USING(true) WITH CHECK(true);
 CREATE POLICY advice_week_logs_runtime ON fitness.advice_week_logs TO fitness_runtime USING(true) WITH CHECK(true);
END IF; END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0019_acceptance_logic');
COMMIT;
