-- 待单独授权后执行。不是版本迁移，不包含密码，不由 migrate.cjs 自动加载。
-- 前提：通过腾讯云 CreateAccount(Type=normal) 安全创建两个全新登录账号。
-- 执行身份：已核验的实例管理账号；业务函数禁止使用该账号。
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DO $$
DECLARE r record;
BEGIN
  IF current_database() <> 'postgres-3wcf5w26'
     OR current_user <> 'cloudbase_postgres_postgres_3wcf5w26' THEN
    RAISE EXCEPTION 'Unexpected database or provisioning identity';
  END IF;
  IF to_regnamespace('fitness') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
    RAISE EXCEPTION 'Initial provisioning only; review existing objects before retry';
  END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('sports_app','sports_migrator')) <> 2 THEN
    RAISE EXCEPTION 'Create the two normal login accounts first';
  END IF;
  FOR r IN SELECT * FROM pg_roles WHERE rolname IN ('sports_app','sports_migrator') LOOP
    IF NOT r.rolcanlogin OR NOT r.rolinherit OR r.rolsuper OR r.rolcreaterole
       OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
       OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid) THEN
      RAISE EXCEPTION 'Login account has unexpected attributes or memberships: %', r.rolname;
    END IF;
  END LOOP;
END $$;
CREATE ROLE fitness_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS;
GRANT CONNECT, CREATE ON DATABASE "postgres-3wcf5w26" TO sports_migrator;
GRANT CONNECT ON DATABASE "postgres-3wcf5w26" TO sports_app;
GRANT fitness_runtime TO sports_app;
COMMIT;
