# 方案 B：账号与首次数据库迁移执行清单

日期：2026-11-27。更新：用户已单独授权并完成第一项账号与权限初始化，见 [执行结果](plan-b-accounts-result-2026-11-27.md)。第二项迁移尚未授权或执行。下文保留执行前检查和分阶段清单，账号不存在的记录为执行前状态。

## 已满足的前提

环境 sports-project-dev-d0c0vbf2ec085，上海，实例 postgres-3wcf5w26；DEDICATED 1 Core / 2 GiB / 20 GB，PostgreSQL 17.11。现有诊断已通过私网 pg.Pool SELECT：172.17.0.12:5432、数据库 postgres-3wcf5w26、TLS 1.3、证书信任及 IP SAN 匹配通过。业务池 max=2 保持不变。

实际 VPC 为 vpc-i67z5qxy，子网 subnet-67t75gsb。早期 vpc-i67z5gxv 是错误值，不得沿用。数据库公网保持关闭；CA 为腾讯云下载的 PEM，不包含私钥。参见 postgres-pool-check-2026-11-27.md。

本轮重新只读查询：fitness schema、fitness_runtime、sports_app、sports_migrator 均不存在。当前管理身份 cloudbase_postgres_postgres_3wcf5w26 属于 pg_tencentdb_superuser，同时具有 BYPASSRLS；不是正式业务账号。管理身份的 rolcreaterole=false 不足以否定腾讯云权限组提供的扩展角色管理能力；具体写入能力仍未验证，遇权限错误停在该步骤。

## 第一项待授权：创建并配置业务数据库身份

1. 通过 PostgreSQL 官方 CreateAccount，Version=2017-03-12、Region=ap-shanghai、DBInstanceId=postgres-3wcf5w26，分别创建 sports_migrator 和 sports_app，Type=normal，OpenCam=false。不创建新的超级管理账号。密码独立随机生成，满足官方复杂度要求，通过受控服务端进程传递；禁止在工具参数、日志、聊天、仓库或前端产物中输出密码。执行工具若不能保护请求中的密码，则改为用户在控制台创建；不得把密码明文传给可记录的通用调用工具。
2. 只读回查两账号的角色属性、继承成员及对象权限；若普通账号带额外权限组或意外授权，暂停并报告，不自动剥夺平台权限。管理 API 授权是否足够必须由实际调用结果证明，SELECT 成功不代表有 CreateAccount 权限。
3. 使用现有管理身份，经私网、严格 TLS，在单个事务内执行 database/operations/prepare-plan-b-roles.sql：创建 NOLOGIN fitness_runtime，给 sports_migrator 目标库 CONNECT/CREATE，给 sports_app CONNECT 并加入 fitness_runtime。该 SQL 不包含密码，不修改平台角色，也不授予 BYPASSRLS/CREATEROLE/超级用户。
4. sports_migrator 只用于迁移并拥有其创建的 fitness 对象；sports_app 只用于服务端业务函数。平台 Auth 用户不是数据库登录账号，本阶段不创建平台用户和学校管理员。

账号创建 API 是两个独立操作，不能随后的 SQL 一并回滚。若中途失败，记录已创建账号，保留未完成状态；不得盲目重试、覆盖密码或扩大权限。SQL 检查为首次初始化设计，重复执行前需检查已有状态。

官方依据：[创建账号参数](https://cloud.tencent.com/document/product/409/109071)、[腾讯云管理角色权限](https://intl.cloud.tencent.com/zh/document/product/409/43242)。API 参数叫 Type，不是 UserType；该接口没有创建 NOLOGIN 组的参数，权限组通过 SQL 创建。

## 第二项待授权：迁移 0001–0005

账号阶段通过后，单独报告结果并请求迁移确认。迁移清单及 SHA-256 见 database/operations/plan-b-migration-manifest.json；校验和与现有执行器一致，按 UTF-8、CRLF 规范为 LF 后计算。执行前重新计算，发现差异立即停止。

复用 cloudfunctions/scripts/migrate.cjs 和 migration-runner.cjs，使用 sports_migrator、原生 PostgreSQL 私网直连、PGSSLMODE=verify-full、rejectUnauthorized=true。迁移池使用既有专用模板 max=1，业务池仍为 max=2。该账号凭据不得出现在业务函数环境。

本地电脑没有私网通道，不能直接用此地址迁移。建议另行授权一个一次性迁移执行函数 sports-db-migrate-once：Nodejs20.19，原 VPC/子网，index.main，无 HTTP 网关/定时触发器；只接收固定发布包，不接受客户端 SQL、文件名、账号或连接串。打包现有迁移执行器、固定五份 SQL 和校验和，保持单连接会话及迁移锁；调用前核验环境、版本、目标库、登录角色和 fitness_runtime，迁移后验证、移除凭据并清理函数。该函数尚未创建，其打包与入口需在迁移获批后完成，不复用只读诊断入口执行写入。

| 顺序 | 文件 | 作用 |
| --- | --- | --- |
| 1 | 0001_initial.sql | 业务基础表、约束、索引和迁移历史 |
| 2 | 0002_real_backend.sql | 历史认证结构、微信关联、设置、审计及凭证加密字段 |
| 3 | 0003_cloudbase_auth.sql | 平台 UID 关联 |
| 4 | 0004_backend_completion.sql | 版本字段、核分与修订记录 |
| 5 | 0005_backend_permissions.sql | 客户端权限撤销、运行组授权、RLS |

执行器持有会话级 advisory lock；每份 SQL 与其版本/校验和在同一事务提交。不是五份文件全局原子事务：第 N 份失败只回滚该份，前面已提交的保留。排障后以相同清单重跑续进，禁止 DROP SCHEMA 重建，禁止 --adopt-existing 掩盖首次迁移问题。首次执行前再确认无 fitness 对象，并只读检查实例已有备份/恢复状态；需要新增备份时另列写入确认。

0005 依赖预先存在的 fitness_runtime，必须按顺序执行。它将三张历史/元数据表排除在运行组授权之外；新增业务表以后需要自己的权限迁移，不修改已执行的历史文件。

## 验收、费用和后续边界

迁移后用两个身份分别验证：sports_migrator 读回五个版本及校验和、对象所有者、RLS 和策略；sports_app 经 max=2 严格 TLS 连接，固定 SELECT 业务表，确认不是对象所有者/超级用户/BYPASSRLS，没有迁移表及旧密码/会话表权限、没有 DDL/角色管理能力。用 has_*_privilege、pg_roles、pg_auth_members、pg_policy 等只读查询核验；检查继承和 PUBLIC 的有效权限，不能只看直接 GRANT。发现业务组之外的平台敏感对象访问权时暂停并单独处理，不更改 auth/storage 的全局默认权限。

正式业务部署前仍需检查真正 PostgreSQL 上的权限边界和并发业务；本地测试不能代替真实 pg.Pool 事务联调。预约、取消改约、签到、幂等和回滚实现不改写。本阶段不导入学生、不创建管理员、不执行 bootstrap、不部署五个业务函数、网关和 Web。

新增账号、权限组及表不新增独立计算实例；会占用现有数据库存储、CPU、WAL/备份空间。一次性迁移函数按实际调用/计算及可能的网络、存储计费，无固定常驻主机/NAT 开支；具体消耗执行后记录，不承诺免费。数据库既有固定估算 352 点/小时，30 天 253440 点保持不变。

授权顺序：先确认“创建两个普通数据库账号及 NOLOGIN 权限组并配置授权”；成功后再确认“一次性迁移执行函数及 0001–0005”。每阶段单独汇报，不把本清单视为云端写入授权。

## 本轮本地验证

`cloudfunctions` 下执行 `npm test`：51 项通过，0 失败。覆盖预约并发、重复请求、取消改约、签到、SQL 审计失败回滚、身份权限和迁移校验和。测试使用本地适配器/PGlite，未连接云数据库执行写入。新增运维授权 SQL 尚未在目标实例执行，其权限适配须在账号阶段核验。
