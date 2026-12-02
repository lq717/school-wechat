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
