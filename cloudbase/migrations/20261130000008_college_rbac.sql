BEGIN;
ALTER TABLE fitness.admin_roles DROP CONSTRAINT admin_roles_role_check;
ALTER TABLE fitness.admin_roles ADD CONSTRAINT admin_roles_role_check
  CHECK (role IN ('administrator','college_administrator','checkin_staff','super_administrator'));
-- 学院名称与当前学生名单使用同一业务字段，精确匹配；不接受客户端临时指定数据范围。
CREATE TABLE fitness.college_access (
  account_id uuid PRIMARY KEY REFERENCES fitness.accounts(id),
  college text NOT NULL CHECK (char_length(btrim(college)) BETWEEN 1 AND 60 AND college=btrim(college)),
  permissions text[] NOT NULL DEFAULT '{}' CHECK (
    permissions <@ ARRAY['students.view','reports.view','reports.export']::text[]
    AND (NOT ('reports.export'=ANY(permissions)) OR 'reports.view'=ANY(permissions))
  )
);
CREATE INDEX college_access_college_idx ON fitness.college_access(college);
ALTER TABLE fitness.college_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fitness.college_access FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON fitness.college_access FROM %I',r);
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
    GRANT SELECT,INSERT,UPDATE,DELETE ON fitness.college_access TO fitness_runtime;
    CREATE POLICY backend_runtime ON fitness.college_access TO fitness_runtime USING (true) WITH CHECK (true);
  END IF;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0008_college_rbac');
COMMIT;
