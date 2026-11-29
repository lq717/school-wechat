BEGIN;
-- 平台角色存在时撤销客户端访问；应用只通过云函数校验身份后访问。
REVOKE ALL ON SCHEMA fitness FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA fitness FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA fitness FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA fitness FROM %I',r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA fitness FROM %I',r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA fitness FROM %I',r);
    END IF;
  END LOOP;
END $$;
-- 不创建可登录角色、不设置密码；运维预先创建的 NOLOGIN 权限组可获得业务权限。
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
    GRANT USAGE ON SCHEMA fitness TO fitness_runtime;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA fitness TO fitness_runtime;
    REVOKE ALL ON fitness.schema_migrations,fitness.password_credentials,fitness.account_sessions FROM fitness_runtime;
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA fitness TO fitness_runtime;
  END IF;
END $$;
-- 防止未来误授表权限绕过云函数；运行权限组使用明确策略。
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='fitness' LOOP
    EXECUTE format('ALTER TABLE fitness.%I ENABLE ROW LEVEL SECURITY',t.tablename);
    IF t.tablename NOT IN ('schema_migrations','password_credentials','account_sessions')
      AND EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
      EXECUTE format('CREATE POLICY backend_runtime ON fitness.%I TO fitness_runtime USING (true) WITH CHECK (true)',t.tablename);
    END IF;
  END LOOP;
END $$;
ALTER DEFAULT PRIVILEGES IN SCHEMA fitness REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA fitness REVOKE ALL ON SEQUENCES FROM PUBLIC;
INSERT INTO fitness.schema_migrations(version) VALUES('0005_backend_permissions');
COMMIT;
