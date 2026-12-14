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
