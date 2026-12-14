# 方案 B 首次业务数据库迁移结果

2026-11-27。用户授权推进迁移，并明确允许把 sports_migrator、sports_app 凭据注入 sports-db-migrate-once 临时函数用于 TLS 登录、固定迁移及权限验证，结束后清理。此前凭据注入审批阻断已解除。

## 执行结果

环境 sports-project-dev-d0c0vbf2ec085 / ap-shanghai；目标库 postgres-3wcf5w26；私网 172.17.0.12:5432，VPC vpc-i67z5qxy / subnet-67t75gsb。未启用数据库公网，未改变 TLS 校验。

凭据注入 RequestId=78ca19d4-6a9c-41c6-9dd5-81a51a0cbca5。

实际迁移调用 FunctionRequestId=7d34643f-947b-4b09-8482-88937feff1cd，返回 success=true、stage=complete；函数耗时 831ms，内部报告 827ms。没有使用 sports_superadmin 或数据库所有者执行迁移。

| 项目 | 结果 |
| --- | --- |
| sports_migrator 登录 | PostgreSQL 私网、TLS 1.3、证书信任和 IP 匹配通过 |
| sports_app 登录 | PostgreSQL 私网、TLS 1.3、证书信任和 IP 匹配通过 |
| 登录身份及数据库 | 与预期账号和 postgres-3wcf5w26 一致 |
| 0001–0005 | 五个版本全部提交，校验和与审核清单一致 |
| 表结构归属 | fitness 下 21 张表，全部由 sports_migrator 持有 |
| RLS | 21 张表全部启用，18 条业务运行策略 |
| 客户端直接访问 | anon/authenticated 无 fitness schema USAGE |
| sports_app 业务权限 | bookings 的 SELECT/INSERT/UPDATE/DELETE 有效权限均存在，实际只读查询成功，预约数量为 0 |
| 受限表 | 无迁移表读写、无旧密码/会话表读取；真实 SELECT 迁移表返回 42501 |
| 其他隔离 | sports_app 无 CREATE schema、无 auth/storage USAGE；无 SUPERUSER/CREATEROLE/CREATEDB/BYPASSRLS |
| 连接清理 | 客户端释放，两个池均结束，残留连接计数均为 0 |

权限检查与结构回查又由独立的 CloudBase 插件只读查询确认，没有仅凭迁移函数响应判定成功。表权限存在不等于已经在真实 PostgreSQL 上完成业务并发/写入联调；该测试仍留待后端部署后的联调阶段。

迁移执行器、版本 SQL 和校验和机制保持不变。仍使用 session advisory lock 与逐版本事务；此次没有失败，因此未声称在云端注入故障验证了回滚。没有运行 bootstrap、导入学生、创建管理员或写入预约等业务数据。

## 临时函数清理

执行 configure-migration-secret.cjs --apply --clear 成功，RequestId=7353fc96-36d8-48ea-bb55-c9fadb8f5ee5。之后读回环境变量仅剩 MIGRATION_APPROVED（disabled），没有 DATABASE_URL 或 APP_DATABASE_URL，触发器为0；读回 RequestId=9ebff925-f684-47db-b5ef-a0ebb6512a1e。

插件 manageFunctions.deleteFunction 返回 `status=timeout, executed=false`：宿主确认框45秒内未收到确认，因此临时函数 sports-db-migrate-once 尚未删除。没有改用其他接口绕过确认。它处于无数据库凭据、无触发器、迁移禁用状态；待插件确认框放行或用户在控制台删除。数据库迁移成功与函数清理未完成分别记录。

## 下一阶段

数据库迁移阶段的连接、身份、建表、版本和权限核验通过。可准备五个正式业务函数及 HTTP 网关；正式部署、服务端凭据注入、运行角色权限、扩容限制及监控配置仍按阶段给出具体操作再确认，不自动沿用本临时函数的凭据注入授权。

本轮随后再次运行本地后端测试：51/51 通过。五个业务函数包已在本地生成并携带公开 CA，入口加载检查通过，包内没有 .env 文件；未部署这些包。package.cjs 新增显式 --ca-file 参数，校验证书类型/有效期、拒绝私钥，现有业务逻辑和事务未改动。

只读查询确认现有 HTTPSERVICE 默认域名 sports-project-dev-d0c0vbf2ec085-1318275899.ap-shanghai.app.tcloudbase.com 可供下一阶段配置五条函数路由，目前尚无这些业务路由；现有静态托管与存储根路由保留。HTTP 网关总开关开启、平台网关鉴权关闭，不据此认定业务鉴权已通过；后续必须验证应用层 accessToken 校验、CORS 及未授权请求拒绝。

下一阶段仍缺学校 SCHOOL_SCOPE、运行环境密钥及部署授权。本地 project.config.json 的小程序 AppID=wx10df80d6d2eb526a，仅证明本地配置，尚不证明云环境关联已完成。运行凭证加密密钥需要独立生成并备份，禁止使用数据库密码替代。
