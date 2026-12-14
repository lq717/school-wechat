# pg.Pool最小只读连接测试

> **最新：pg.Pool连接验证已通过。** 用户确认密码来自CloudBase“数据库密码”页面后，保留同一密码，仅改用已核验的平台角色cloudbase_postgres_postgres_3wcf5w26，登录和固定SELECT成功；TLS、数据库身份、会话超时及连接池释放均通过。此前root账号的28P01记录保留在下文，最新证据见文末。

本轮用户已配置本地DATABASE_URL，并明确授权在VPC云函数中使用该连接串进行固定只读测试。本轮不使用该管理账号部署正式后端，不创建账号、不修改密码、不执行迁移、DDL或业务DML。

## 配置与安全边界

- 环境sports-project-dev-d0c0vbf2ec085，ap-shanghai；VPC vpc-i67z5qxy，子网subnet-67t75gsb。
- 目标172.17.0.12:5432，数据库postgres-3wcf5w26，配置的登录账号root_postgres-3wcf5w26。身份来自本地URL元数据检查，不代表认证已经成功。
- 使用既有poolOptionsFromEnv/createPoolFromEnv，max=2、production、DEDICATED、verify-full、rejectUnauthorized=true；CA为用户提供的公开PEM，临时函数内路径certs/ca.pem。
- 函数无公开路由、触发器，公网出站DISABLE。未修改数据库公网、VPC、安全组或TLS策略。
- 插件没有从本地受保护文件注入环境变量的参数；为避免密码进入工具输出，新增本地configure-probe-secret.cjs。该脚本从被Git忽略的.env.connection-check.local和已登录临时管理凭据读取秘密，在进程内通过官方TCB SDK经HTTPS配置唯一的临时诊断函数，只输出成功标志与RequestId。没有将密码写入代码包或新的明文文件，也不回显错误原文/Token。

## 实际步骤及RequestId

1. 创建前函数列表0个，RequestId=5d4bd623-3856-4f7b-93d0-7041a112cb19。
2. 本地语法检查通过、诊断包复用现有固定SELECT脚本与pg锁定依赖。为脚本增加会话超时/只读权限元数据，以及成功时release/end之后的连接池计数报告；未引入写SQL。
3. 创建临时sports-private-net-probe：Nodejs20.19、256MB、30秒；RequestId=d4134a92-4518-42df-a7e0-303e242e4601。
4. 本地SDK注入连接变量，RequestId=bc82ce00-3956-48b0-9e73-9f1b84357146。MCP读回Active、DATABASE_URL/CA变量存在、正确VPC/子网；读取未请求明文环境变量，RequestId=a8b4d6b8-bb4a-4f00-ab28-3b1508163600。
5. 调用一次，RequestId=678330d7-7eed-4c6b-b274-e665a2e5b749；Node v20.19.3。

## 结果

| 检查 | 实测结果 |
| --- | --- |
| 私网TCP | 成功 |
| TLS链/地址 | 成功，TLSv1.3、tlsAuthorized=true、addressMatched=true，SAN=172.17.0.12，握手412ms |
| pg.Pool登录 | 失败，SQLSTATE **28P01**，213ms返回 |
| 固定SELECT | 未执行；在pool.connect认证阶段已失败 |
| 实际数据库/当前角色SQL | 尚未验证；这里只能确认配置的目标与账号，不能当作服务器认证结果 |
| 超时 | 配置连接等待5000ms，本次认证失败提前返回，没有触发超时。没有人为断网/慢SQL来测试超时分支 |
| release/end | 认证未成功，没有借出client；脚本finally中的pool.end正常结束后错误才返回。成功连接的client.release与池计数验收仍待通过登录后验证 |
| 附带Auth检查 | 本次函数公网出站关闭，8秒失败；这是既有诊断的附带项，不影响已经明确收到的PG认证错误结论。此前普通公网出站开启时Auth链路通过记录仍有效 |

错误28P01指密码认证失败，不能据此认定是证书、VPC或5秒超时问题。可能是所填密码不属于当前root账号，或连接串中的密码编码与实际密码不一致。未读取数据库密码哈希，也不记录用户的密码或连接串。没有自动猜测其他平台账号或重复尝试。

## 迁移前置判断

**不满足完整迁移前置条件。** 网络、CA和TLS已经通过，账号认证仍阻断。需用户确认root账号对应密码及URL编码（只编码密码部分一次），或另行准备获授权的专用测试账号后，再执行相同只读验证。当前密码来源若为CloudBase页面的“数据库密码”，不能未经验证就视为TencentDB root账号密码。

即使后续root登录通过，也不将其作为正式运行账号；运行账号与fitness_runtime权限组、迁移身份/DDL授权仍须分别确认。0001–0005执行前仍需具体写入授权，本轮没有执行。

## 清理

已移除临时函数中的DATABASE_URL，更新RequestId=98b941d7-cf85-4c15-8542-d9b58b8e0a71；读回Active且变量不存在，RequestId=96d29677-0c36-4b3d-8bb4-de87bf13d741。不更改本机用户配置。

删除函数请求被插件宿主确认等待45秒超时，executed=false；没有绕过确认机制，临时函数未清理成功，需要在控制台精确删除sports-private-net-probe。该函数无数据库连接串、无公开路由/触发器，公网出站关闭。旧代码ZIP宿主确认超时残留不属于数据库验证结果，不删除未知对象。

## @编码修正后的复测

用户明确要求使用更新后的文件复测。复用上轮保留的临时函数（lam-ek5ps8z3），未创建新网络资源或正式业务函数。本地SDK重新注入配置RequestId=1c56ea50-911d-4b98-b069-24ac3ea66563；读回Active、连接变量存在、正确VPC/子网，RequestId=e3725256-5020-428a-b0a4-83ce736a651f。

单次调用RequestId=8e385f07-e0a6-49e2-b9da-8f7282bb2c1c：私网TCP、TLSv1.3、证书链及IP匹配通过，握手368ms；pg.Pool认证171ms返回28P01，未执行固定SELECT。没有制造超时、换账号或重置密码。

随后本地隐私检查仅输出布尔值：hasEncodedAt=true，hasDoubleEncodedAt=false，driverDecodesPasswordAsExpected=true。未输出密码、密码片段、长度或哈希；不能据此证明密码本身正确。当前错误不再归因于@未编码，需确认该密码属于当前root账号，或另行准备已授权专用账号。迁移前置仍未通过。

复测后已再次移除DATABASE_URL，RequestId=d55c68e1-b3d2-4acb-b3b4-f07528ae291b；继续按已有授权清理函数，不更改本机用户配置。

此次临时函数删除成功，RequestId=53aa7ffb-b946-4827-b2e7-6f9c24a01445；随后读回函数列表确认清理结果。本轮结束时不再沿用前一轮“临时函数待删除”的历史状态。

## CloudBase密码来源确认后的成功验证

用户提供截图确认密码来自CloudBase“数据库密码→重置密码”。该入口不等同TencentDB控制台root账号密码；之前仅从账号列表得到root用户名，不能推出此入口的密码对应root。此次先只读核实CloudBase默认管理角色为cloudbase_postgres_postgres_3wcf5w26，可登录且可CONNECT目标数据库，再基于既有只读诊断授权仅验证这一个已存在的平台角色；没有批量试账号、修改密码或创建角色。

configure-probe-secret.cjs增加仅用于诊断的--platform-login选项，在进程内覆盖用户名，保留密码、URL编码、目标和TLS配置；首次验证前未修改用户本地文件。临时函数创建RequestId=0206f880-8b39-44df-b6ba-2184344d7fed；注入配置RequestId=84880a30-a0b5-4fb1-8694-a8c69530de01。

单次调用RequestId=16777cc5-8d4e-4628-91ac-29650edc14bf，固定SELECT返回：

| 项目 | 实测值 |
| --- | --- |
| ok | 1 |
| database_name | postgres-3wcf5w26 |
| role_name | cloudbase_postgres_postgres_3wcf5w26 |
| PostgreSQL | 17.11 |
| pg.Pool连接耗时 | 103ms，连接及查询/清理总计203ms |
| backend_ssl | true |
| 客户端TLS | encrypted=true，authorized=true，TLSv1.3 |
| 证书地址校验 | addressMatched=true，SAN=IP Address:172.17.0.12 |
| 池上限/连接等待 | max=2，5000ms |
| 会话语句/锁/空闲事务超时 | 10s / 3s / 15s |
| CONNECT / CREATE schema权限 | true / true |
| 角色属性 | NOSUPERUSER、NOCREATEROLE、BYPASSRLS |
| 释放结果 | clientReleased=true，poolEnded=true，total=0，idle=0，waiting=0 |

这里证实**用户当前提供的CloudBase密码可以用于这个平台管理角色**，不泛化成所有实例/版本都必然采用同一映射。附带Auth检查因临时函数公网出站关闭而失败，所以旧综合探针顶层success=false；数据库SELECT子项success=true，不能将综合Auth项误读为数据库仍登录失败。此前Auth普通公网出站401验证通过的证据独立保留。

验证成功后已在被忽略的.env.connection-check.local中只替换用户名为cloudbase_postgres_postgres_3wcf5w26，密码原有编码保持不变。没有在报告/工具日志中打印密码或完整连接串。该BYPASSRLS数据库所有者只用于获授权诊断，不部署为正式运行账号。

### 迁移前置与清理

**连接层前置已满足，可以继续准备迁移审批材料，但还不能直接执行迁移。** 当前只读查询显示fitness schema、fitness_runtime、sports_app、sports_migrator均不存在。迁移角色/受限运行账号和0005所依赖的NOLOGIN组还需准备并核验；当前平台管理角色无CREATEROLE，不能假定它可以创建角色。正式DDL、授权及0001–0005执行仍需分别具体确认。本轮只有固定SELECT和只读元数据查询，无建表、迁移或业务写入。

测试后已移除临时函数DATABASE_URL，RequestId=d11e11a0-2653-477c-9da1-bde16f0cdac3，后续按已有授权删除并读回确认。

临时函数删除成功，RequestId=558c7732-7bcc-4552-ba25-7dc3508dd1b9；删除后再查询函数列表确认。此阶段数据库连接验证已完成，不留诊断函数或其中的连接凭据。
