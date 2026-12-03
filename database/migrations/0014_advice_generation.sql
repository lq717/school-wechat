BEGIN;
CREATE TABLE fitness.ai_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), version integer NOT NULL DEFAULT 1,
 enabled boolean NOT NULL DEFAULT false, provider text NOT NULL DEFAULT 'openai-compatible' CHECK(provider IN ('openai-compatible','ollama')),
 endpoint text NOT NULL DEFAULT '', model text NOT NULL DEFAULT '', secret_ref text NOT NULL DEFAULT 'FITNESS_LLM_API_KEY',
 delay_hours integer NOT NULL DEFAULT 48 CHECK(delay_hours BETWEEN 1 AND 168),
 timeout_seconds integer NOT NULL DEFAULT 60 CHECK(timeout_seconds BETWEEN 5 AND 180),
 max_retries integer NOT NULL DEFAULT 2 CHECK(max_retries BETWEEN 0 AND 5),
 template text NOT NULL DEFAULT '根据已核定成绩和训练库方案，生成简短总体评价、重点项目原因及每周提示。不得修改分数、等级、动作或训练强度。',
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO fitness.ai_settings(id) VALUES(true);
CREATE TABLE fitness.advice_jobs (
 id uuid PRIMARY KEY,report_id uuid NOT NULL REFERENCES fitness.fitness_reports(id) ON DELETE CASCADE,
 report_version integer NOT NULL,config_version integer NOT NULL,published_at timestamptz NOT NULL,
 due_at timestamptz NOT NULL,status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','generating','ready','failed')),
 attempts integer NOT NULL DEFAULT 0,lease_id uuid,lease_until timestamptz,next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 advice jsonb,generated_at timestamptz,
 UNIQUE(report_id,report_version,config_version,published_at)
);
CREATE INDEX advice_jobs_due_idx ON fitness.advice_jobs(status,next_attempt_at,due_at);
CREATE INDEX advice_jobs_report_idx ON fitness.advice_jobs(report_id,generated_at DESC);
ALTER TABLE fitness.ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitness.advice_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fitness.ai_settings,fitness.advice_jobs FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON fitness.ai_settings,fitness.advice_jobs FROM %I',r); END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
  GRANT SELECT,INSERT,UPDATE,DELETE ON fitness.ai_settings,fitness.advice_jobs TO fitness_runtime;
  CREATE POLICY backend_runtime ON fitness.ai_settings TO fitness_runtime USING(true) WITH CHECK(true);
  CREATE POLICY backend_runtime ON fitness.advice_jobs TO fitness_runtime USING(true) WITH CHECK(true);
 END IF;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0014_advice_generation');
COMMIT;
