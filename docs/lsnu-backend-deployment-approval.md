# 乐山师范学院 LSNU：业务后端部署执行清单

> 2026-11-28 用户已取消“必须先设置独占配额才能联调网关”的阶段限制；该项仅保留为上线前待办。当前网关写入确认清单见 [默认并发联调清单](http-gateway-approval-2026-11-28.md)，本文件较早的网关暂停条件不再适用于本轮联调。

> 执行更新：用户确认后五个业务函数已创建、配置已读回、未登录拒绝测试通过。最大独占配额 API 返回服务端错误，网关路由按本清单暂停开放。见 [部署结果与支持材料](backend-deployment-result-2026-11-27.md)。下文保留执行前清单。

2026-11-27。用户指定学校名“乐山师范学院”、SCHOOL_SCOPE=LSNU（区分大小写）。学校官网 https://www.lsnu.edu.cn/。仅据公开信息核对学校名称；不从互联网推断管理员、学生名单、密码或微信应用归属。

## 当前材料

0001–0005 已迁移、21 张表和 RLS 已验收，两个普通账号私网 TLS 已验证，详见 postgres-migration-result-2026-11-27.md。正式业务函数尚未部署。

五个独立函数包已带 certs/ca.pem，PGSSLMODE=verify-full、rejectUnauthorized=true、max=2。现有业务事务与幂等代码不改写。服务端生产变量已本机准备，通过 Windows 当前用户 DPAPI 整体加密保存在 cloudfunctions/.env.runtime-protected.local，并确认 Git 忽略；仅含 sports_app 业务数据库凭据与独立随机 CREDENTIAL_KEY，不包含迁移或超级管理账号。重复准备会复用已生成的加密密钥，不覆盖密钥，避免未来预约凭证无法解密。需要用户在自己的密码管理系统备份该密钥；当前 DPAPI 文件不能作为跨机器可恢复备份的证明。

runtime-deployment.cjs 默认不写云端；--prepare-local 只保存本机密文；--apply --function <固定函数名> 才通过既有官方 SDK 写该函数环境和普通公网 HTTPS 出站配置，输出仅有名称、结果与 RequestId。密文从 stdin 交给本机 pwsh 解密，明文不进命令参数或日志，不注入长期腾讯云 SecretId/SecretKey。

## 本阶段待明确授权的云端操作

1. 在 sports-project-dev-d0c0vbf2ec085 / ap-shanghai 创建五个 Event Function，index.main，Nodejs20.19，VPC vpc-i67z5qxy / subnet-67t75gsb，使用准备好的独立代码包。先核验函数尚不存在，禁止覆盖其他资源。

| 名称 | 内存 MB | 超时秒 | 目标并发实例上限 | 最大独占配额 MB |
| --- | --- | --- | --- | --- |
| auth | 256 | 30 | 2 | 512 |
| appointment | 256 | 30 | 3 | 768 |
| checkin | 256 | 30 | 2 | 512 |
| fitness | 256 | 30 | 2 | 512 |
| admin | 512 | 120 | 1 | 512 |

2. 明确允许把 sports_app 的 DATABASE_URL 与独立预约凭证加密密钥 CREDENTIAL_KEY，注入且仅注入这五个函数的服务端环境变量，长期供业务运行；以及 NODE_ENV=production、SCHOOL_SCOPE=LSNU、WECHAT_APP_ID=wx10df80d6d2eb526a、TCB_ENV/TCB_REGION、证书路径、超时和 Auth 地址。具备函数配置读取权限的云端管理员可查看环境变量；不能将其称为只有函数可解密的秘密托管。密码和密钥不进入仓库、前端、聊天、调用参数或日志。
3. 开启五个函数的普通公网出站以访问 CloudBase Auth HTTPS；不创建 NAT/EIP、不配置固定公网出口，数据库仍只连 172.17.0.12:5432。迁移函数没有此依赖，业务函数需要独立验证 Auth 可达性。
4. 通过官方 SCF PutReservedConcurrencyConfig（2018-04-16）在 Namespace=sports-project-dev-d0c0vbf2ec085、Region=ap-shanghai 为各函数设置表中 ReservedConcurrencyMem，再 GetReservedConcurrencyConfig 读回。维持 Event 默认单实例单请求，不开启多并发。这里是最大独占配额，不是预置实例，不购买常驻预置并发。部署后实际限制/内存与预算若不符，暂停网关暴露，不无上限扩容。
5. 在已有 HTTPSERVICE 默认域名 sports-project-dev-d0c0vbf2ec085-1318275899.ap-shanghai.app.tcloudbase.com 增加五条 /auth、/appointment、/checkin、/fitness、/admin 路由，分别指向同名 Event Function（SCF 上游）。不覆盖现有静态托管或存储根路由，不绑定自定义域名，不申请新证书。
6. 继续以应用层 CloudBase Auth accessToken 校验业务身份和权限；登录/刷新入口需要可到达。不能只依赖网关开关判定认证成功。按现有静态管理端 origin 配置/验证浏览器 CORS；不允许 * 任意来源，不把来源白名单当权限控制。
7. 执行无业务写入的部署冒烟测试：未登录请求受保护接口必须拒绝；错误 JSON/方法应拒绝；OPTIONS/CORS、TLS、日志脱敏和连接释放符合预期。不自动注册账号、导入名单或创建预约数据。CloudBase 用户管理 DescribeUserList/CreateUser/ModifyUser 的执行角色权限需实际验收；发现缺权限时报告具体动作，不自动扩大 CAM 权限或注入长期云密钥。

代码发布与网关是两步。先确保五个函数及配置、限制读回正确，再创建路由。平台网关鉴权总开关当前关闭，已知状态不等于应用失去认证；本阶段验证应用层拒绝行为，不擅自全局切换网关认证影响已有平台路由。

## 连接与成本

业务池每实例最多2连接；上述实例数量下稳态预算20，按发布交叠及预留计50。配额约束活跃并发，空闲温实例的连接回收不是瞬时硬上限，必须结合 pg_stat_activity/实例指标观察。全池错误/超时、连接数、调用失败与限流应检查，不能将数据库 max_connections=2048 当作可承受2048个活跃查询。

数据库既有估算 352 点/小时不变。函数、网关、日志及流量按实际消耗计费，不新增固定主机/NAT/预置实例。完整费用预警及数据库/函数报警需要确认通知接收人或现有通知模板；当前 LogServices 为空，不能宣称 CLS 和告警已落地。本阶段可完成部署与受控冒烟测试，正式开放学校使用前必须另行完成日志投递、通知绑定及告警测试。

## 已核实与未核实项

- 管理端默认地址：https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com，已在安全域名名单，不需要新增学校官网为业务来源。
- Vue 管理端 .env.production.local 已配置公开网关地址，文件被 Git 忽略；没有配置数据库或加密密钥。
- Vue 管理端生产构建通过；runtime-deployment.cjs 语法检查、初次本地加密保存、重复读取复用密钥检查均通过，默认运行确认 cloudWrites=false。
- 小程序本地 project.config.json AppID=wx10df80d6d2eb526a；尚未证明腾讯云账号/环境与该小程序关联，留到小程序接入阶段用控制台与开发者工具核验，不伪造已关联状态。
- sports-db-migrate-once 删除重试仍被插件45秒宿主确认超时阻止（executed=false），无凭据、无触发器、迁移禁用。需用户控制台删除或恢复宿主确认；不更换接口绕过。该清理事项不要求重新评估已通过的数据库迁移。

完成本阶段后立即报告函数/路由/拒绝行为结果；管理员初始化、名单导入、Web 静态托管上传和小程序发布分别列出具体操作再确认。

官方接口依据：[最大独占配额设置](https://cloud.tencent.com/document/product/583/51245)、[配额读回](https://cloud.tencent.com/document/product/583/51247)。
