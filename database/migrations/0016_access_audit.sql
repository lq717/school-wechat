BEGIN;
DELETE FROM fitness.admin_roles WHERE role='administrator' AND account_id IN (SELECT account_id FROM fitness.admin_roles WHERE role='super_administrator');
CREATE TABLE fitness.access_logs (
 id uuid PRIMARY KEY,actor_id uuid REFERENCES fitness.accounts(id),actor_name text NOT NULL,
 role text NOT NULL,operation text NOT NULL,success boolean NOT NULL,error_code text NOT NULL DEFAULT '',
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX access_logs_time ON fitness.access_logs(occurred_at DESC,id);
CREATE INDEX access_logs_actor ON fitness.access_logs(actor_id,occurred_at DESC);
ALTER TABLE fitness.access_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fitness.access_logs FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON fitness.access_logs FROM %I',r); END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
  GRANT SELECT,INSERT ON fitness.access_logs TO fitness_runtime;
  CREATE POLICY backend_runtime ON fitness.access_logs TO fitness_runtime USING(true) WITH CHECK(true);
 END IF;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0016_access_audit');
COMMIT;
