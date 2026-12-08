# LSNU：默认并发下 HTTP 网关联调确认清单

> 执行更新：用户已明确授权，五条路由已创建，23项真实 HTTP 检查全部通过；见 [执行结果](http-gateway-result-2026-11-28.md)。下文保留执行前清单。

2026-11-28。用户明确要求最大独占配额改为上线前待办，不再作为 HTTP 网关联调前置条件。网关写入仍需先确认。本轮只读检查/调用已有函数；没有重部署、改配置、执行迁移或写业务数据。

## 本轮验证结果

五个函数全部 Active，ReservedConcurrencyMem=0 表示未设置函数独占配额，继续使用平台默认/共享额度，不表示不能调用。函数列表 RequestId=d77e133d-e1e4-44c4-8cd3-7abbb6b1591c。

| 函数 | 验证的真实读取动作（无登录态） | 返回 | 耗时ms | FunctionRequestId |
| --- | --- | --- | --- | --- |
| auth | getSession | UNAUTHENTICATED | 7 | 734ffd24-064e-4d17-95ea-5f36874577a5 |
| appointment | getSlots | UNAUTHENTICATED | 7 | 7ff93942-ec21-4d60-a6c7-7bbea74854e0 |
| checkin | getSessions | UNAUTHENTICATED | 8 | 7971393a-49b8-452d-95d1-c2c6eeea9aea |
| fitness | getReports | UNAUTHENTICATED | 8 | 92c3a1ce-f8ec-4598-be62-1f2b4c1e82f0 |
| admin | getSessions | UNAUTHENTICATED | 7 | fb02393e-cf63-42a3-bc23-3488d8f672b3 |

无效测试凭证校验返回平台登录失效，328ms，FunctionRequestId=cd9d2631-1c4a-43c6-982a-ef1e1a2692b5，证明现有业务函数能经 HTTPS 访问 Auth 并拒绝无效凭证。未进行压力测试，不能推断峰值吞吐能力。

官方 SDK 只读核对五个函数全部环境变量与本机加密配置，结果一致；保留 pg.Pool max=2、sports_app、严格 TLS、LSNU。未输出秘密。读回 RequestId：auth=56ae589e-7792-4c41-a62a-1ff7384cff81，appointment=61ce8104-716e-4efd-bae3-bc669e518547，checkin=04e602fa-74e0-4a99-aac5-1b46d13ec1f3，fitness=db33e4ab-bbbb-4f62-9b4f-58d61003596b，admin=0b2e5a3f-5012-4261-be71-98755d4289b4。

只读数据库回查：max_connections=2048；sports_app 有 fitness schema/预约表 SELECT 权限、无迁移历史读取权限、无 BYPASSRLS；当前该账号连接数快照0。accounts/students/bookings/sessions 均为空。

边界：未登录读取在执行 SQL 前被拒绝，因此这些调用不证明业务函数已经成功执行 SQL。数据库的私网严格 TLS 和受限账号连接沿用已完成的迁移阶段验证；当前目录权限检查是独立管理链路查询。没有可用学校预录业务账号，不能声称已完成有效登录、学生与管理员权限隔离或真实业务成功读取测试。为遵守禁止写数据要求，不创建测试账号或伪造学生/管理员身份。

## 待确认的五条路由

基地址：`https://sports-project-dev-d0c0vbf2ec085-1318275899.ap-shanghai.app.tcloudbase.com`。

均指向已经存在的 Event Function，upstreamResourceType=SCF，版本使用平台默认流量，无函数代码/配置改动，不绑定新域名，不修改其他现有路由。业务 POST；OPTIONS 仅用于浏览器预检，不返回业务数据。

| 路径 | 已有上游函数 | 路由身份认证 auth | 函数内业务校验 |
| --- | --- | --- | --- |
| /auth | auth | false：登录/刷新必须能在无有效 accessToken 时到达 | login 验证预录用户名密码，refresh 验证刷新令牌；其他动作要求令牌，预录/停用/重置等管理动作另外校验管理员 |
| /appointment | appointment | true：要求 CloudBase 登录身份 | 额外验证 accessToken、LSNU UID 关联及学生绑定；仅本人预约 |
| /checkin | checkin | true | 额外验证 accessToken、LSNU 关联及 administrator/checkin_staff 角色 |
| /fitness | fitness | true | 额外验证 accessToken、LSNU 学生绑定；仅本人已发布成绩 |
| /admin | admin | true | 额外验证 accessToken 和 LSNU 角色；大部分操作须 administrator，部分场次/签到相关读取允许 checkin_staff，以现有后端逐动作规则为准 |

显式路由参数：domain=上述 HTTPSERVICE 域名；path/targetName 按表；enable=true，enablePathTransmission=false，enableSafeDomain=true；auth 按表。后四条开启路由身份认证，不通过关闭鉴权解决兼容错误。/auth 的公开登录入口不等于开放未认证业务查询，函数内按动作执行现有认证/权限校验；不新增公开注册、邮箱/短信或匿名登录方式。

Web 沿用 `Authorization: Bearer <accessToken>`；仅携带平台身份还不足以取得 LSNU 学生或管理员业务权限。网关的角色身份与 PostgreSQL 中学校业务角色必须区分。现有客户端也支持请求体令牌供其他入口使用；开启鉴权的 HTTP 路由以请求头登录身份为前提。

保持网关全局鉴权开关及既有路由不变，仅配置五条新路由的身份认证。若平台要求额外全局策略/权限变更，报告具体失败与影响，不自动给匿名用户放行受保护路由。新路由读取回确认 auth、资源、路径及 CORS 设置正确后再验收。

## CORS 与风险

路由开启跨域校验，网关处理已有安全域名名单内的来源；现有管理端 origin 为 `https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com`，不添加任意通配来源。不会把 CORS 当作认证，也不会在本轮修改整个环境已有域名名单。验收管理端来源、非白名单来源及带 Authorization 的 OPTIONS。现有名单中的其他来源不因本轮自动移除。

默认并发下，每个实例最多2个连接；总连接近似 `2 × 同时保留连接的实例数` 加其他来源。独占配额未生效，不能宣称总连接最多20或50；空闲温实例、发布交叠与慢事务还会增加瞬时连接压力。2048是连接槽位配置，不是1核2GiB的安全活跃查询数。联调采用低频、逐项请求，不做并发压测，不扩大规格；上线前须落实可验证的扩容/连接预算及告警。

网关是公网 HTTPS 入口，匿名和无效请求仍可能产生认证函数/网关消耗；尤其 /auth 登录入口应在上线前落实限频及费用预警。本轮不购买预置并发、NAT、EIP或新实例，不改变数据库公网与 TLS。

## 确认后的验证顺序

1. 创建五条路由并读回；当前上述域名业务路由为空，读回 RequestId=12876d96-98b2-4366-a926-019d03a2464d。
2. 实际 HTTP 验证：后四条无令牌/无效令牌被拒绝；/auth 的 getSession 等受保护动作同样被拒绝，不能返回学生/管理数据。构造角色、UID 或 userInfo 不能越权。
3. 验证 OPTIONS/CORS、POST/错误JSON、错误处理与无敏感日志。不用错误密码尝试真实用户，不调用注册/预录/导入/预约等写动作。
4. 如用户另行提供既有预录测试账号并允许正常登录，可在保持业务只读的前提下验证真实角色读取、数据库连接与权限隔离。否则如实保留有效登录、成功业务读取和真实角色隔离未验收，不为补齐测试自动创建账号/数据。

当前未发现平台文档把独占配额设为创建 HTTP 路由的前提；官方列出的前提是环境及已部署函数。这不等于已经实测创建路由成功，最终以获批后的 API 返回为准。如果平台实际返回必须设置独占配额的限制，则记录原始错误/RequestId，仅暂停相应步骤。

独占配额错误单独保留为上线前待办：FailedOperation.UpdateFunctionConfiguration，RequestId=5eae9ab8-ded1-45a4-a0f0-6eba58602b23。本轮不重试该写接口。

参考：[HTTP访问云函数](https://docs.cloudbase.net/service/access-cloud-function)、[路由网关身份与业务权限](https://docs.cloudbase.net/authentication-v2/auth/auth-gateway)、[CORS设置](https://docs.cloudbase.net/service/safety-domain)。
