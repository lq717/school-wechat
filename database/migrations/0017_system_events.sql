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
