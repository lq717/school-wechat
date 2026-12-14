# LSNU HTTP 网关创建与只读联调结果

2026-11-28。用户明确授权创建五条路径、匿名登录入口及其余路由身份认证；禁止重部署函数、修改数据库和写正式业务数据。以下操作均在 sports-project-dev-d0c0vbf2ec085 / ap-shanghai。

基地址：`https://sports-project-dev-d0c0vbf2ec085-1318275899.ap-shanghai.app.tcloudbase.com`。

## 已创建并读回

| 路径 | SCF Event 上游 | 路由身份认证 | 跨域校验 | 创建 RequestId |
| --- | --- | --- | --- | --- |
| /auth | auth | false；仅登录/刷新入口可无有效 accessToken 到达，其他动作由函数鉴权 | true | e6177b32-38eb-49e5-819d-a62303e8ac39 |
| /appointment | appointment | true | true | 6fa7447c-d7f4-4e6e-bada-83c6c8abf3c8 |
| /checkin | checkin | true | true | 6afeff2d-ef7a-49e9-8965-446161c367bc |
| /fitness | fitness | true | true | 00682878-c178-425d-821f-ab86993b7bd9 |
| /admin | admin | true | true | b12c4474-fce3-409c-b532-fd9c96325346 |

路由均 enable=true、enablePathTransmission=false、upstreamResourceType=SCF，绑定既有同名函数。未重新部署函数、改函数环境变量、增加版本、扩大权限、切换全局鉴权、修改已有路由或绑定新域名。最大独占配额没有成为此次路由创建前置限制。

创建后完整路由读回 RequestId=1345ae6f-6550-461d-9a6b-5bd7fdd5a2a3。原有 STATIC_STORE 与 STORAGE 根路由对象逐项比较，与操作前一致。全局 HTTP 服务开启/全局鉴权关闭为操作前既有状态，前后均未变化：操作前 RequestId=0fa9276b-1c89-4345-993d-88616bb6fc76，操作后=cc8d6a67-c07a-4ae9-b083-820d4f828a5f。后四条路由的身份认证为路由级配置，并已通过真实请求验证生效，不将全局既有状态误报为本轮关闭鉴权。

## 真实 HTTPS 检查

首次验证 appointment 的4项请求后创建其余路由；全部创建后完成全量检查，并加入可复核断言再次验证，最终23/23通过、0失败。没有使用真实密码、有效登录凭据或业务写入动作。完整状态、耗时、响应头与 RequestId 见 [JSON结果](http-gateway-results-2026-11-28.json)，脚本为 cloudfunctions/scripts/verify-http-gateway.cjs。

| 检查 | 覆盖 | 实际结果 |
| --- | --- | --- |
| 无凭据调用受保护业务读取 | appointment/checkin/fitness/admin | HTTP401，MISSING_CREDENTIALS |
| 无效测试凭据调用 | 同上 | HTTP401，INVALID_CREDENTIALS |
| auth/getSession 无登录态 | auth | HTTP200 的业务失败信封，UNAUTHENTICATED，无数据 |
| auth/getSession 无效测试凭据 | auth | HTTP200 的业务失败信封，UNAUTHENTICATED，无数据 |
| 登录入口缺少参数（没有尝试真实账号） | auth/login | HTTP200 / INVALID_ARGUMENT，证明匿名请求能到达参数校验；不代表真实登录成功 |
| 错误 JSON | auth | HTTP200 / INVALID_ARGUMENT |
| 不支持的 GET | auth | HTTP405 / INVALID_ARGUMENT |
| 可信管理端 OPTIONS | 五条路由 | HTTP204，允许精确 origin、POST 和 content-type/authorization |
| 非可信 origin 的 OPTIONS | 五条路由 | HTTP204，但无 Access-Control-Allow-Origin，浏览器不能读取业务响应 |

可信测试 origin：`https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com`。

跨域校验复用现有可信安全域名名单，没有增加通配来源或关闭校验。已有名单中还包括环境自有域名与原有本地开发条目，本轮没有改变整个环境的名单以免影响既有资源。不将 CORS 当作服务器身份认证；非浏览器可以发送请求，但仍必须满足路由及业务鉴权。

## 数据与验证边界

联调后只读回查 fitness.accounts/students/bookings/sessions 均0行，迁移历史仍5个版本，sports_app 当前连接数快照0。没有初始化管理员、学生、场次、预约或其他业务数据，没有修改数据库结构、数据库公网或 TLS。pg.Pool max=2 及事务保持已有配置，未重部署函数。

当前没有可用学校预录业务账号，所以尚不能证明有效登录后的学生/管理员隔离、成功的业务 SQL 查询或端到端预约事务。后四条拒绝发生在网关，不能当作数据库连通测试；/auth 无效登录态检查也不能代替业务数据库读写测试。数据库严格 TLS 和受限身份曾在迁移阶段验证通过，但当前 HTTP 有效身份链路仍待真实账号验收。本轮没有为补齐测试伪造身份或创建测试数据。

## 后续待办

- 最大独占配额保留为上线前待处理，错误及 RequestId 沿用 backend-deployment-result-2026-11-27.md。默认扩容下每实例2连接不等于总连接上限2，也不能把原目标20/50当成已生效限制；需要上线前落实连接预算、并发/费用告警。
- 本阶段不是生产开放验收；有效身份业务联调、日志/通知告警绑定、Web实际上传及小程序接入仍未完成。
- 临时迁移函数原先因插件删除确认超时未清理，本轮未重试或绕过；其凭据已经清除、迁移禁用。

结论：五条路由创建成功，匿名登录入口可到达，受保护接口拒绝缺失/无效凭据，错误响应与 CORS 检查通过；本轮授权范围已执行完成，无路由冲突或需关闭鉴权解决的问题。
