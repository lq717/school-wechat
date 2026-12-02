# 校园体测数据库

当前权威迁移来源为 database/migrations，执行入口为 cloudfunctions/scripts/migrate.cjs。完整说明见 [后端接入](../docs/backend-deployment.md)。

2026-12-01：新增本地迁移 `0010_notifications`，提供通知草稿、发布与账号送达/阅读回执表，附带 RLS 和运行角色权限。未执行云端迁移；详见 [通知说明](../docs/notifications.md)。

2026-11-30：新增本地迁移 `0008_college_rbac`，为学院授权表配置约束、RLS 及运行组权限，旧学校/学生账号保持有效。尚未执行真实云端迁移。授权边界见 [学校与学院权限隔离](../docs/rbac-school-college.md)。

0001–0004 保留历史链，0005_backend_permissions 增加权限隔离和 RLS。执行器统一开启事务、加全局迁移锁、记录版本和内容校验和。旧库建立校验和须先核对结构，再显式 --adopt-existing。schema.sql 只供独立本地数据库初始化，不能代替正式迁移历史检查。

平台 auth schema 不直接修改；fitness.accounts 按平台 UID 关联学生/角色。password_credentials 与 account_sessions 仅为空的历史结构，不再参与认证。

迁移角色与运行角色分离。运行数据库账号需由运维建立并加入 NOLOGIN 权限组 fitness_runtime，迁移前该组应已存在。迁移不创建登录账号、密码或平台用户。未建立权限组时不会自动开放业务权限。PUBLIC、anon、authenticated 无业务访问；RLS 只为运行组提供业务策略。运行账号不能是表所有者、超级用户或 BYPASSRLS。新增表须附带权限与策略迁移。

已采用方案 B：DEDICATED 1 Core / 2 GiB / 20 GB 已升级，2026-11-27 已通过私网 pg.Pool 与严格 TLS SELECT 核验，继续保留现有迁移与事务。已授权创建 sports_migrator、sports_app 和 fitness_runtime 并回查权限，见 [账号初始化结果](../docs/plan-b-accounts-result-2026-11-27.md)；0001–0005 云端迁移也已完成，见下方迁移结果。

2026-11-27 经用户授权，0001–0005 已在目标云数据库成功执行，21 张表及权限已验收，见 [迁移结果](../docs/postgres-migration-result-2026-11-27.md)。未初始化管理员或导入业务数据。
