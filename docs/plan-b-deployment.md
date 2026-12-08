# 方案 B：标准规格 PostgreSQL 发布执行说明

> 2026-11-28：五条业务 HTTP 路由已创建并完成23项只读请求/认证拒绝/CORS检查，见 [网关联调结果](http-gateway-result-2026-11-28.md)。有效登录业务联调和正式上线检查尚未完成。

> 最新进度：五个正式业务函数已部署，SCHOOL_SCOPE=LSNU，服务端配置和鉴权拒绝测试已验证；最大独占配额设置失败，网关尚未开放，见 [部署结果](backend-deployment-result-2026-11-27.md)。

> 当前进度：2026-11-27 已完成 0001–0005 云端迁移，sports_migrator/sports_app 私网 TLS 登录、RLS 和受限权限均已验收。临时函数凭据已清除，删除因插件确认超时尚未完成。详情见 [迁移结果](postgres-migration-result-2026-11-27.md)。以下早期阶段记录和待办以该结果更新为准。

日期：2026-11-27。目标环境 sports-project-dev-d0c0vbf2ec085 / ap-shanghai。

## 决策、当前事实和授权

采用 DEDICATED、1 Core / 2 GiB / 20 GB，继续 Node.js pg.Pool；不实施 RPC 改造。保留现有 SQL、事务、幂等、角色校验和 database/migrations 历史。五个函数继续为 Event Function（index.main），Web 使用事件函数的 HTTP 网关访问，不改写成监听9000端口的 HTTP Function。

2026-11-27 更新：实例 postgres-3wcf5w26 已升级为 DEDICATED 1 Core / 2 GiB / 20 GB，并通过私网 pg.Pool、证书链与 IP 地址匹配核验。max_connections=2048，实际 VPC=vpc-i67z5qxy、子网=subnet-67t75gsb、端点=172.17.0.12:5432；数据库公网关闭。用户名密码登录已开启；日志投递与正式业务监控尚未验收。业务账号与权限组已获授权创建并回查，迁移尚未执行，具体分阶段写入清单见 [迁移执行清单](plan-b-migration-approval.md)。

用户自行在控制台升级。其余云端写入——数据库角色/建表迁移/管理员初始化、函数与网络配置、网关、静态托管、告警策略与通知——均须先给出操作清单并获确认。没有授权前，只能读状态、检查本地材料。该文档、JSON 和 env 模板不执行任何云端写入。

## 本地交付物

- cloudfunctions/deployment/plan-b.json：逻辑发布计划，含目标规格、扩容上限、连接预算、费用和监控阈值；不是 CloudBase CLI/API 配置，禁止直接上传。
- cloudfunctions/.env.example：业务运行变量模板，不含口令。复制到被忽略的 .env.runtime.local 后安全填写。
- cloudfunctions/.env.migration.example：迁移/初始化专用模板，使用不同的受控数据库账号，不部署到业务函数。
- cloudfunctions/scripts/deployment-preflight.cjs：默认仅检查本地材料；--resolve-private-dns 才会进行只读 DNS 解析，不连接数据库、不执行 SQL。

```powershell
# cloudfunctions 目录；只运行本地检查和构建
npm test
npm run build
npm run deployment:check
# 填写真实配置后检查；以下仍不连接数据库
node --env-file=.env.runtime.local scripts/deployment-preflight.cjs
# 如需私网 DNS 校验，在目标 VPC 的受控执行机中使用；只解析，不做 SQL
node --env-file=.env.runtime.local scripts/deployment-preflight.cjs --resolve-private-dns
```

检查返回0表示本地材料齐全，2表示仍有待办，1表示配置文件无法解析。即使返回0也不是云端状态的证明：plan中的核验字段必须来自实际读回和联调记录。它是最终投产材料检查，不代替分阶段发布；首次创建函数前，某些监控项目必然尚未完成。

## 网络与安全：先核实，再填写

1. 用户在控制台确认目标规格、不可回退提示和迁移/中断风险，完成升级。
2. 只读确认 DEDICATED、1核、2GiB、20GB、状态可用，获取当前实例 ID、内网 host/port、数据库名称、实际 max_connections、VPC/子网及允许访问规则。不得猜测这些值。
3. 云函数接入与数据库内网端点可达的 VPC/子网；优先同地域、同VPC。安全组或平台私网策略仅允许所需来源及数据库端口，以控制台实际提供的机制为准。保持数据库公网访问关闭，不为本地电脑迁移临时开公网。
4. 迁移在可达该内网的受控执行机上完成，例如现有VPC主机或已有私网通道。创建新主机/VPN/网络资源同样须确认。普通本地笔记本不能仅凭内网地址连库。
5. 云函数必须仍能 HTTPS 访问 CloudBase Auth 的 signin/token/user/me/signout 及所需用户管理 API。VPC 路由/NAT或平台出口按实际网络验证；不能为了连PG导致认证出网失效，也不自动购买NAT或固定出口IP。
6. PGSSLMODE=verify-full；私有CA按控制台要求提供PGSSLROOTCERT。证书域名与私网IP不一致时核验PG_TLS_SERVERNAME。不得设置rejectUnauthorized=false或通过sslmode=disable绕过。域名入口需从实际执行网络校验所有解析地址均为内网；本地配置检查不会自动证明DNS和网络可达。
7. 凭据只配置在服务端，不进入Web VITE变量、小程序源码或部署日志。运行账号不是表所有者、超级用户、BYPASSRLS；迁移账号单独保存。使用已有执行角色临时凭据进行CloudBase用户管理，分别核验DescribeUserList/CreateUser/ModifyUser的权限，不假定已授予。

## 连接入口和预算

首发选内网直连入口＋全局pg.Pool，便于最大程度复用现有会话与事务实现。以后如改用平台连接池入口，必须验证显式事务内同连接保证。迁移始终使用保持会话的直连入口，因为migration-runner使用session advisory lock。

| 函数 | 初始最大实例数 | 每实例PG连接上限 | 超时 | 内存 |
| --- | ---: | ---: | ---: | ---: |
| auth | 2 | 2 | 30秒 | 256MB |
| appointment | 3 | 2 | 30秒 | 256MB |
| checkin | 2 | 2 | 30秒 | 256MB |
| fitness | 2 | 2 | 30秒 | 256MB |
| admin | 1 | 2 | 120秒 | 512MB |

这些是保守首发值，不是对平台限制或吞吐的保证。常态20条；发布期间按两份实例重叠40条，另预留迁移/监控/运维10条，总预算50条。要求50 <= floor(实际max_connections * 70%)；不满足就降低函数实例数/池大小，不能擅自升规格或修改PG系统参数。还需计入实际环境内其他客户端。

运行默认：PG_POOL_MAX=2、连接等待5秒、空闲连接10秒、语句10秒、锁等待3秒、空闲事务15秒。admin导入/核分可在独立函数配置中将语句超时提高到60秒，保持120秒函数超时并做500行实测。迁移模板使用池1、语句/空闲事务300秒。每个函数设置不同PG_APPLICATION_NAME便于定位。任何超时变更都不得取消原子性或拆成非事务写入。

Node.js云运行时必须核对平台当前支持列表。已有锁文件中bson7要求Node >=20.19.0；不能仅凭“Node20”标签认定兼容。优先使用平台实际支持、满足依赖要求的运行时，在相同版本验证生产依赖。尚未填写cloudRuntimeId就是阻断项。

## 执行顺序与确认点

### 0. 用户控制台升级

确认1核/2GiB/20GB、不可回到微型共享、切换时段及预计352点/小时。完成后由代理只读复查。任务提交成功不等于实例已可用。没有正式数据不代表平台认证与已有托管文件可以删除。

### 1. 内网与角色准备（写入前确认）

提交拟配置的VPC/子网/安全组或私网策略、运行时及角色清单。保留数据库公网关闭。确认实际连接预算、TLS和Auth HTTPS路径。用受限测试连接只读核验SELECT 1、TLS、当前角色和max_connections；此类数据库检查也在升级完成并确认执行范围后进行。

预先建立或核验NOLOGIN权限组fitness_runtime，并让业务登录账号继承它；迁移账号负责DDL，业务账号不负责DDL。平台是否允许创建角色必须实际确认，不能假设云开发管理账号等同超级用户。若平台约束与0005迁移不兼容，先报告并准备最小增量修正，不能取消权限保护。

### 2. 建表迁移（写入前确认）

备份/快照和恢复路径核验后，在受控内网执行机运行。先查fitness.schema_migrations及实际结构；只在空库应用0001–0005。已有历史缺校验和时不自动adopt，先核对。

```powershell
# 以下是未来获批后执行的云端写入命令，本轮没有执行
node --env-file=.env.migration.local scripts/migrate.cjs
```

逐项核对表、索引、外键、RLS、runtime权限、迁移版本与校验和。禁止函数冷启动自动建表，禁止重跑初始迁移覆盖数据。首次空库没有历史幂等记录，不需要运行历史加密脚本。

### 3. 首个管理员（写入前确认）

优先使用已核验的平台UID，指定学校标识和用户名。管理员初始化账号使用迁移专用配置；执行bootstrap后立即清除初始化变量。随后用少量获授权测试名单、学生账号、签到人员账号验证角色边界。不得将tests/fixtures导入正式环境。

### 4. 五函数部署（写入前确认）

构建五份Event Function产物，安装锁定的生产依赖并核验Node版本，检查没有.env、私钥、tests和虚构名单。逐个列出函数名、运行时、入口、内存、超时、最大实例数、VPC、环境变量名称及权限，隐藏所有密钥值。auth→appointment→checkin→fitness→admin，路由尚未开放前做受控验证。

TCB_ENV、TCB_REGION、SCHOOL_SCOPE、CREDENTIAL_KEY、WECHAT_APP_ID按已核验值配置。DATABASE_URL使用运行角色内网连接串；不部署迁移角色和BOOTSTRAP变量。公开CA证书如需随包提供须单独审查，禁止夹带私钥。

### 5. 日志、费用与监控（写入前确认）

按下节绑定实际实例和五个函数，确认日志投递正常并触发测试通知。当前费用/监控JSON只描述意图，不是API请求。监控接收人、通知模板、实例ID/Uid必须真实提供。未测试通知不算配置完成。

### 6. 网关与前端（写入前确认）

保留Event Function的HTTP网关访问方式，路由对应/auth、/appointment、/checkin、/fitness、/admin。登录/刷新/预检允许请求到达；所有业务仍核验平台Token和学校角色。CORS_MODE=gateway，来源由环境安全域名配置，不让函数再注入Access-Control-Allow-Origin。不能将Event入口当成HTTP Function部署。

Web域名、根路径或/cloud-admin/由用户确定；如部署子路径须先配置Vite base。不能覆盖现有__auth目录。VITE_CLOUD_FUNCTION_BASE_URL仅为公开HTTPS网关地址。小程序在函数验证完成后填写backendConfig.cloudEnvId并核验AppID绑定；本地尚未填写，避免抢先连接未完成的业务服务。

### 7. 受控验收与开放

保留并运行已有预约/权限/幂等/回滚测试。真实PostgreSQL多连接另验：最后一名额争抢、同学生不同场次竞争、双向改约、签到/取消竞争、容量修改与预约竞争、提交成功响应丢失后原requestId重放、审计失败整体回滚、连接中断恢复。旧PGlite测试不能替代云端多连接结论。

微信真机验证可信openId/appId，Web验证登录/刷新/退出、名单导入、核分、发布撤回；学生不得读取他人成绩或管理接口。测试完成并由用户确认后再开放使用。

## 费用与告警配置草案

标准版每周期330000点。数据库：352点/小时；28天236544、30天253440、31天261888，分别剩93456、76560、68112点供其余资源使用。计算是资源点占用，不等于另加一笔253.44元账单。

拟配置周期累计消耗80%/90%/95%预警，即264000/297000/313500点。80%需检查剩余天数与未来数据库固定支出，90%通知负责人，95%紧急确认额度与流量。按周期剩余小时乘352点，再加业务预测，评估是否超额。用量统计可能延迟，告警不是实时断路器。当前只读详情EnableOverrun=true，不擅自关闭或变更；是否限制超额、是否加购资源由用户决定。

数据库监控数据用QCE/POSTGRES，DEDICATED维度resourceId=升级后实际实例ID；策略接口命名空间POSTGRESQL，绑定还需要实际Uid和地域。先查询平台指标支持项再创建，不猜固定上限或API参数。

| 监控 | 草案阈值/规则 |
| --- | --- |
| Connections | 真实max_connections的70%持续5分钟预警，85%持续2分钟严重 |
| Cpu | >=80%持续5分钟预警 |
| MemoryRate | >=85%持续5分钟预警 |
| StorageRate | >=80%预警，20GB下对应约16GB使用量 |
| Deadlocks/LongWaiting | 出现新增死锁或持续锁等待时检查事务与流量 |
| 云函数 | 调用量、FunctionError、FunctionTimeout、FunctionThrottle、FunctionDuration；错误/超时/限流出现即预警，延迟基线按首轮实测设定 |
| 应用失败 | CLS解析cloud_request JSON的success/code，关注INTERNAL_ERROR、BACKEND_NOT_CONFIGURED、AUTH_SERVICE_UNAVAILABLE；权限拒绝、约满等业务错误分别统计 |

函数捕获业务异常后可能返回HTTP200，因此平台FunctionError可能为0；必须结合应用日志。日志只记录请求号、函数组、成功与错误码、耗时，不记录请求体、Token、口令、预约凭证或完整headers。通知测试不得靠伪造线上业务错误，可使用平台测试通知能力。

## 回滚与停止条件

升级不可回到微型共享，由用户确认。函数失败恢复上一代码版本并保持迁移向前兼容，不自动DROP表或删除数据。建表迁移失败由事务回滚；未知提交结果先查迁移历史/校验和，不盲目重跑。网络、TLS、角色、预算、日志或通知任一关键条件不满足，暂停该阶段，不开放数据库公网或降低认证来绕过。

## 官方核验来源

- [Node.js 与云函数](https://docs.cloudbase.net/database/postgresql/nodejs-cloud-function)
- [连接管理：直连、池化入口与会话](https://docs.cloudbase.net/database/postgresql/connection-management)
- [CloudBase计费概述](https://cloud.tencent.com/document/product/876/127357)
- [CloudBase能力：云函数VPC](https://cloud.tencent.com/document/product/876/120713)
- [PostgreSQL监控指标](https://cloud.tencent.com/document/product/248/45104)

当前未核验的实际值：升级后实例ID/规格、连接端点、VPC/子网/访问规则、max_connections、CA/证书名称、可用云运行时、网关/Web域名、学校标识、管理员UID、告警通知接收人。不得将这些空值替换为猜测或示例资源ID。
