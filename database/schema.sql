-- PostgreSQL / psql 全新数据库入口；已有数据库请按 README 顺序执行新增迁移。
\set ON_ERROR_STOP on
\ir migrations/0001_initial.sql
\ir migrations/0002_real_backend.sql
\ir migrations/0003_cloudbase_auth.sql
\ir migrations/0004_backend_completion.sql
\ir migrations/0005_backend_permissions.sql
\ir migrations/0006_super_administrator.sql
\ir migrations/0007_login_attempt_limits.sql
\ir migrations/0008_college_rbac.sql
\ir migrations/0008_exempt_application.sql
\ir migrations/0009_colleges_session_scope.sql
\ir migrations/0010_notifications.sql
\ir migrations/0011_feedback.sql
\ir migrations/0012_feedback_reads.sql

\ir migrations/0013_class_comparison.sql
\ir migrations/0014_advice_generation.sql
\ir migrations/0015_college_messages.sql
\ir migrations/0016_access_audit.sql

BEGIN;
ALTER TABLE fitness.notifications DROP CONSTRAINT notifications_category_check;
ALTER TABLE fitness.notifications ADD CONSTRAINT notifications_category_check CHECK(category IN ('arrangement','policy','feedback','booking','results','advice','review','warning'));
ALTER TABLE fitness.notifications DROP CONSTRAINT notifications_audience_check;
ALTER TABLE fitness.notifications ADD CONSTRAINT notifications_audience_check CHECK(audience IN ('students','college_admin','managers'));
ALTER TABLE fitness.notifications ADD COLUMN event_type text,ADD COLUMN destination jsonb NOT NULL DEFAULT '{}';
CREATE TABLE fitness.automation_settings(
 id boolean PRIMARY KEY DEFAULT true CHECK(id),version integer NOT NULL DEFAULT 1,
 rules jsonb NOT NULL DEFAULT '{"booking":true,"results":true,"advice":true,"review":true,"warning":true,"feedback":true}',
 failed_score numeric NOT NULL DEFAULT 60 CHECK(failed_score>0 AND failed_score<=100),
 decline_delta numeric NOT NULL DEFAULT 1 CHECK(decline_delta>0 AND decline_delta<=30),
 exempt_min integer NOT NULL DEFAULT 5 CHECK(exempt_min BETWEEN 2 AND 100),
 exempt_percent integer NOT NULL DEFAULT 20 CHECK(exempt_percent BETWEEN 1 AND 100),
 exempt_days integer NOT NULL DEFAULT 7 CHECK(exempt_days BETWEEN 1 AND 90)
);
INSERT INTO fitness.automation_settings(id) VALUES(true);
CREATE TABLE fitness.automation_events(
 id uuid PRIMARY KEY,scope text NOT NULL,event_key text NOT NULL,event_type text NOT NULL,
 notice_id uuid REFERENCES fitness.notifications(id),status text NOT NULL CHECK(status IN ('delivered','disabled','empty')),
 recipients integer NOT NULL DEFAULT 0,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(scope,event_key)
);
CREATE INDEX automation_events_time ON fitness.automation_events(created_at DESC,id);
CREATE TABLE fitness.health_alerts(
 id uuid PRIMARY KEY,scope text NOT NULL,event_key text NOT NULL,kind text NOT NULL CHECK(kind IN ('failed','decline','exempt_cluster')),
 academic_year_start integer NOT NULL,college text NOT NULL,class_name text NOT NULL,
 student_id uuid REFERENCES fitness.students(id),report_id uuid REFERENCES fitness.fitness_reports(id),
 title text NOT NULL,body text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(scope,event_key)
);
CREATE INDEX health_alerts_scope_time ON fitness.health_alerts(scope,college,created_at DESC,id);
DO $$ DECLARE t text;r text; BEGIN
 FOREACH t IN ARRAY ARRAY['automation_settings','automation_events','health_alerts'] LOOP
  EXECUTE format('ALTER TABLE fitness.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON fitness.%I FROM PUBLIC',t);
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON fitness.%I FROM %I',t,r);END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON fitness.%I TO fitness_runtime',t);
   EXECUTE format('CREATE POLICY backend_runtime ON fitness.%I TO fitness_runtime USING(true) WITH CHECK(true)',t);
  END IF;
 END LOOP;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0017_system_events');
COMMIT;

BEGIN;
CREATE TABLE fitness.archive_releases(
 id uuid PRIMARY KEY,batch_id uuid NOT NULL REFERENCES fitness.result_batches(id),batch_version integer NOT NULL,
 academic_year_start integer NOT NULL,batch_name text NOT NULL,test_date date NOT NULL,
 created_by uuid NOT NULL REFERENCES fitness.accounts(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(batch_id,batch_version)
);
CREATE TABLE fitness.archive_records(
 id uuid PRIMARY KEY,release_id uuid NOT NULL REFERENCES fitness.archive_releases(id),
 report_id uuid NOT NULL REFERENCES fitness.fitness_reports(id),report_version integer NOT NULL,
 student_id uuid NOT NULL REFERENCES fitness.students(id),student_no text NOT NULL,student_name text NOT NULL,
 college text NOT NULL,major text NOT NULL,class_name text NOT NULL,sex text,college_year integer,
 total_score numeric,grade text,scoring_version text NOT NULL,payload jsonb NOT NULL,UNIQUE(release_id,report_id)
);
CREATE INDEX archive_records_owner ON fitness.archive_records(student_id,report_id,release_id);
CREATE INDEX archive_records_college ON fitness.archive_records(college,class_name,student_no);
CREATE INDEX archive_releases_year ON fitness.archive_releases(academic_year_start DESC,created_at DESC,id);
CREATE TABLE fitness.archive_events(
 id uuid PRIMARY KEY,batch_id uuid NOT NULL REFERENCES fitness.result_batches(id),actor_id uuid NOT NULL REFERENCES fitness.accounts(id),
 action text NOT NULL CHECK(action IN ('publish','withdraw','annual_archive')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$ DECLARE t text;r text; BEGIN
 FOREACH t IN ARRAY ARRAY['archive_releases','archive_records','archive_events'] LOOP
  EXECUTE format('ALTER TABLE fitness.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON fitness.%I FROM PUBLIC',t);
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON fitness.%I FROM %I',t,r);END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
   EXECUTE format('GRANT SELECT,INSERT ON fitness.%I TO fitness_runtime',t);
   EXECUTE format('CREATE POLICY backend_runtime ON fitness.%I TO fitness_runtime USING(true) WITH CHECK(true)',t);
  END IF;
 END LOOP;
END $$;
CREATE FUNCTION fitness.protect_archive_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'ARCHIVE_IMMUTABLE'; END $$;
CREATE TRIGGER archive_records_immutable BEFORE UPDATE OR DELETE ON fitness.archive_records FOR EACH ROW EXECUTE FUNCTION fitness.protect_archive_snapshot();
CREATE TRIGGER archive_releases_immutable BEFORE UPDATE OR DELETE ON fitness.archive_releases FOR EACH ROW EXECUTE FUNCTION fitness.protect_archive_snapshot();
INSERT INTO fitness.schema_migrations(version) VALUES('0018_health_archives');
COMMIT;

\ir migrations/0019_acceptance_logic.sql
\ir migrations/0020_booking_cancellation.sql
\ir migrations/0021_exemption_school_review.sql
