# 方案 B 数据库账号初始化结果

2026-11-27。依据用户对账号与权限初始化的明确确认执行。环境 sports-project-dev-d0c0vbf2ec085 / ap-shanghai，数据库实例及目标库均为 postgres-3wcf5w26。

## 已执行及验证

1. 本地 CloudBase 插件确认账号级登录 READY；STS 读回 AccountId=100031422248、PrincipalId=100055675442，RequestId=521cbf10-0658-4167-8fe2-8029a71f0876。执行前确认 fitness、三个业务角色均不存在。
2. 使用现有腾讯云官方 CommonClient 调用 PostgreSQL CreateAccount（2017-03-12），两个账号均 Type=normal、OpenCam=false。为避免通用工具参数泄露密码，创建由本机受控 SDK 进程完成；工具输出仅有账号名、成功标志和 RequestId。
3. CloudBase 插件 managePgDatabase execute 执行 prepare-plan-b-roles.sql 的等价事务，创建 fitness_runtime 并授权。返回 success=true，随后以只读 SQL 确认实际状态，不仅依赖执行响应。

| 账号/组 | LOGIN | 超级用户 / CREATEROLE / CREATEDB / BYPASSRLS | CONNECT 目标库 | CREATE schema | 成员关系 |
| --- | --- | --- | --- | --- | --- |
| sports_migrator | 是 | 均否 | 是 | 是 | 无 |
| sports_app | 是 | 均否 | 是 | 否 | fitness_runtime |
| fitness_runtime | 否 | 均否 | 否 | 否 | 无 |

创建 sports_migrator RequestId：979ecb44-0bea-400a-89b4-e8e8c9a994d4。

创建 sports_app RequestId：5d4b42c0-06a8-4c6c-abdf-ba28d10ce102。

运行账号对 auth、storage、cloudbase_migrations、extensions、supavisor schema 均没有 USAGE/CREATE，相关表/视图的 SELECT 有效权限统计为 0；public schema 有 USAGE，无 CREATE，表/视图 SELECT 权限统计为 0。检查考虑角色继承与 PUBLIC 有效权限，未撤销或修改平台对象权限。

随机密码各不相同且满足官方规则。仅以 Windows 当前用户 DPAPI 加密形式保存在 cloudfunctions/.env.plan-b-accounts.local，该文件已由 git check-ignore 确认忽略；没有把密码写入代码或输出。后续受控部署进程需用相同 Windows 用户解密，不能把密文当作数据库密码。不要删除此文件或无故重跑账号创建脚本；脚本检测已有状态文件时主动拒绝重复执行。

## 边界及下一阶段

本阶段未创建 fitness schema、表、平台 Auth 用户、管理员或业务数据；未执行迁移 0001–0005；未创建/部署云函数，未更改 VPC、数据库公网或 TLS。

当前核验的是数据库目录中的角色和有效权限，尚未用这两个新账号从 VPC 进行独立密码/TLS 登录测试。原管理账号的私网 TLS SELECT 已通过，不能将其结果当作新账号登录验证。下一阶段需在一次性迁移执行环境中先校验 sports_migrator 的真实登录身份、严格 TLS 和超时配置，再执行获批的固定迁移清单；任一检查失败应在迁移前停止。

迁移函数、0001–0005 及迁移后的受限运行账号检查仍需下一次具体授权，依据 plan-b-migration-approval.md；不会因本次账号授权自动执行。
