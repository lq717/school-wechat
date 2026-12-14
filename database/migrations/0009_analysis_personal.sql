BEGIN;
CREATE TABLE fitness.analysis_personal (
  report_id uuid PRIMARY KEY REFERENCES fitness.fitness_reports(id) ON DELETE CASCADE,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  imported_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON fitness.analysis_personal FROM PUBLIC;
ALTER TABLE fitness.analysis_personal ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
    GRANT SELECT ON fitness.analysis_personal TO fitness_runtime;
    CREATE POLICY backend_runtime ON fitness.analysis_personal TO fitness_runtime USING (true);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fitness_admin') THEN
    GRANT SELECT,INSERT,UPDATE,DELETE ON fitness.analysis_personal TO fitness_admin;
    CREATE POLICY backend_admin ON fitness.analysis_personal TO fitness_admin USING (true) WITH CHECK (true);
  END IF;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES ('0009_analysis_personal');
COMMIT;
