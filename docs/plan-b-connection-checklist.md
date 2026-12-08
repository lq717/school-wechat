# 方案 B：私网连接验证前配置清单

> 2026-11-27 后续API核验更正：子网和PG实例实际VPC为 **vpc-i67z5qxy**，此前输入vpc-i67z5gxv不匹配。诊断函数已成功创建并实测：TCP通过、PG入口拒绝TLS，Auth尚未通过。本文下方保留前期清单，执行时以 [最新诊断记录](private-probe-result-2026-11-27.md) 为准。

2026-11-27。仅本地准备；本轮没有连库、创建角色、修改 SSL/安全组、部署诊断或业务函数。

## 目标及证据

用户提供的控制台截图确认：sports-project-dev-d0c0vbf2ec085，上海；实例 postgres-3wcf5w26 运行中，PG17.11，1 Core / 2 GiB / 20GB；VPC vpc-i67z5gxv、子网 subnet-67t75gsb；172.17.0.12:5432；公网 IPv4 未开启。截图安全组“暂无数据”，强制 SSL 关闭，证书下载不可用。

上一轮控制面 SELECT 返回 max_connections=2048、超级用户保留10，数据库名 postgres-3wcf5w26；控制面执行角色为数据库所有者，CREATEROLE=false、BYPASSRLS=true；未发现 fitness_runtime。控制面后端 ssl=off 及观察地址不是用户侧私网端点 TLS/可达性的证明。以上不是本轮重新实测。

## 网络配置清单

| 项目 | 配置/验收要求 |
| --- | --- |
| 函数地域与运行时 | ap-shanghai；Event Function，Nodejs20.19，index.main（正式业务仍为既有五函数） |
| VPC 绑定 | vpc.vpcId=vpc-i67z5gxv，vpc.subnetId=subnet-67t75gsb；部署后读回实际 VpcConfig，不凭提交成功判定 |
| 数据库目标 | 内网直连172.17.0.12:5432；迁移也使用保持会话的直连入口 |
| 子网与路由 | 核验子网归属、可用地址、ACL及路由；同 VPC 不等于所有访问规则自动允许 |
| 数据库安全组 | 截图未关联。先读取现状与平台支持机制，提出限制到函数实际来源的 TCP5432 规则；不能把“暂无数据”认定为已安全或已放通；不开放0.0.0.0/0 |
| 函数来源地址 | 按当前 SCF 网关模型核实实际来源；不假定每个函数实例都直接占用子网IP，也不盲目将数据库VIP当来源 |
| 公网 | 数据库公网保持关闭。函数出站 HTTPS 与数据库公网访问是两件事 |
| Auth 出站 | 优先核验“公网访问＋VPC”组合，支持则保留平台公网出口；不预先购买 NAT/固定公网IP。仅当实际产品模式需要且现有出口不能满足时另报费用与方案 |
| 执行位置 | 优先使用已有同VPC受控执行机；没有可用执行机时，可另申请一个临时诊断 Event Function。两者的连接测试均先确认；本机没有私网通道时不直接试连 |

CloudBase函数VPC配置字段是 vpcId/subnetId；SCF当前官方网络文档明确支持“同时配置公网访问与私有网络”。旧版仅内网模式需要NAT的说明不能套用于所有模式。实际CloudBase控制台/API是否暴露对应选项仍须核验，不能根据SCF文档认定目标环境已经开启。

## SSL 与证书配置清单

1. **强制SSL关闭不等于不支持TLS**：它描述是否拒绝非SSL客户端。需要确认实例实际TLS服务开关及证书状态，截图下载不可用、此前后端ssl=off说明该项尚未就绪或尚未核明。
2. 先确认CloudBase该实例支持的SSL配置入口（必要时从“跳转实例”进入）。普通TencentDB PG官方支持启用SSL并下载CA，但不能因此认定CloudBase托管实例具备完全相同的管理权限。若当前产品不提供能力，应联系平台确认，不能直接关闭客户端校验。
3. 如需启用SSL、生成/刷新证书或启用强制SSL，都是**云端配置写入**，另行确认；普通PG官方文档提示启用SSL可能重启实例，要安排窗口。应保护当前私网地址172.17.0.12，不增加公网入口。
4. 提供可信CA链文件（PEM）、有效期、SHA-256指纹、证书SAN及保护地址。应用只需要公开CA，不需要服务器私钥；不从未经验证的连接中抓取证书后直接当可信CA。
5. 保留 PGSSLMODE=verify-full、ssl.rejectUnauthorized=true，PGSSLROOTCERT指向可信CA文件。若证书SAN包含172.17.0.12，可直接按IP验证；若只有平台提供的DNS名称，先核对名称与该私网入口的对应关系，再决定PG_TLS_SERVERNAME或私网DNS方案，不能随意填写一个名字绕过校验。
6. 当前安装的pg在TLS连接选项中传入host，IP连接也会进行服务器身份验证；SSL不支持、CA不可信、SAN不匹配、证书过期均须失败。不得改用ssl=false、rejectUnauthorized=false或NODE_TLS_REJECT_UNAUTHORIZED=0。
7. 测试同时记录客户端TLS encrypted/authorized/协议/证书指纹和pg_stat_ssl。若代理处终止TLS，后者可能false；必须解释真实链路，不能仅凭其中一个字段认定全链路加密。

## 数据库账号和角色清单

数据库TCP登录账号、CloudBase终端用户、CAM部署身份分别管理；API Key/平台accessToken不能代替pg.Pool的数据库用户名密码。截图“重置数据库密码”不展示实际用户名，也不证明能创建任意角色。不得自动重置已有密码（会影响连接）。

优先只读核对“跳转实例→数据库管理→账号管理”是否可用及现有账号、继承关系。普通TencentDB PG官方有该入口，但CloudBase实例是否开放自定义LOGIN/NOLOGIN角色尚待实际确认。此前控制面角色无CREATEROLE，不能用它承诺创建角色成功，也不使用查询到的内部postgres角色尝试登录。

| 用途 | 建议身份（名称是拟定值，尚未创建） | 权限边界 |
| --- | --- | --- |
| 最小连接测试 | 已批准的专用测试登录账号，或已核验的后续运行账号 | CONNECT及自身连接/角色元数据读取，不读业务数据、不需DDL |
| 角色准备 | 平台支持的账号管理员 | 经确认创建/配置角色；不注入业务函数 |
| 迁移 | sports_migrator | CONNECT、创建fitness schema并拥有本项目迁移对象；能执行既有GRANT/REVOKE/RLS和迁移锁；不修改auth/storage等平台schema |
| 运行权限组 | fitness_runtime（NOLOGIN） | 保持0005迁移定义的业务表、序列及RLS授权；排除迁移历史及旧密码/会话表 |
| 函数运行 | sports_app（LOGIN，INHERIT fitness_runtime） | NOSUPERUSER、NOCREATEDB、NOCREATEROLE、NOBYPASSRLS，非业务表所有者；不继承迁移或平台管理身份 |

账号名/权限是待审批设计，不是已存在事实。由用户在受控环境文件/云函数配置中安全填入数据库名、用户名、URL编码后的密码；不发到聊天或提交仓库。若平台禁止创建受限角色，这是迁移阻断项，不能退回使用BYPASSRLS业务连接。真实角色还须检查PUBLIC、其他继承组及跨schema有效权限，属性正确不等于已最小授权。

## 已准备的最小SELECT脚本

cloudfunctions/scripts/verify-private-pg.cjs复用现有poolOptionsFromEnv/createPoolFromEnv，仅执行固定SELECT；不导入业务入口、不执行迁移或初始化。保留pool max=2及原有事务代码。默认运行不连接；--connect须在用户批准后、可达私网的位置使用。它是受控执行机CLI脚本，不是可直接上传的云函数包；如选择临时函数，先提供独立入口和最小依赖清单供审批。

必须配置：NODE_ENV=production、PG_TENANT_TYPE=DEDICATED、PGSSLMODE=verify-full、PG_POOL_MAX=2、DATABASE_URL（172.17.0.12:5432/postgres-3wcf5w26）、PGSSLROOTCERT、必要时已核验PG_TLS_SERVERNAME。其余连接超时沿用现有工厂。不得把迁移账号配置部署到业务函数。

```powershell
# cloudfunctions目录；本轮仅执行这类本地操作
node --check scripts/verify-private-pg.cjs
node scripts/verify-private-pg.cjs
# 未来用户批准、账号/证书就绪并具备私网路径后才可执行；本轮没有执行
node --env-file=.env.connection-check.local scripts/verify-private-pg.cjs --connect
```

成功验收：SELECT1成功、实际数据库/角色正确、客户端TLS校验通过；记录证书、版本、连接上限和角色属性，不输出密码、完整URL、Token或错误原文。脚本失败不自动重试、不降低TLS。SQL返回角色特权仅供审查，不表示角色已通过权限验收。

## Auth与其他外部依赖：待获批实测

从同一个实际诊断函数网络路径验证DNS、TCP443及HTTPS证书，而不是用本机成功代替。项目cloudbase-auth.ts根据已核验CLOUDBASE_AUTH_BASE_URL请求signin、token、user/me、user/signout；cloudbase-users.ts通过TCB SDK调用DescribeUserList/CreateUser/ModifyUser。须纳入实际Auth域名与SDK最终使用的TCB API域名，不能只测一个通用网站。

第一轮仅允许GET user/me、不带Token/账号；预期401/403可以作为链路可达证据，但不能证明登录正常。404说明路径或路由尚不对，5xx不能判定依赖健康。不调用signin/token/signout或账号写API，避免创建会话或改状态。可另批准DescribeUserList的最小只读权限测试，不返回名单详情；HTTPS通不等于CAM权限足够。SDK临时凭据由执行角色提供，不在包内写长期密钥。

## 下一次测试前提交的确认范围

1. 先确认是否需SSL启用、证书生成、安全组、账号/角色准备等写入；逐项列配置、作用范围、重启/计费影响，不自动执行。
2. 若已有同VPC执行机：申请一次TLS验证＋上述固定SELECT。若没有：另申请临时诊断函数的名称、Nodejs20.19、VPC/子网、公网出站模式、256MB、30秒、并发限制及日志/少量调用费用；不加HTTP公开路由、不部署五个业务函数，完成后的删除也另行确认。
3. 同次测试申请Auth无凭据GET；若需TCB只读API，明确额外请求。失败记录脱敏错误分类，不返回Token或用户明细。
4. 私网、证书、受限账号、Auth出站任一项未通过，不进入迁移。连接测试批准不包含迁移或正式部署批准。

## 官方依据

- [CloudBase函数配置与VPC字段](https://docs.cloudbase.net/cli-v1/functions/configs)
- [SCF网络模式与容量](https://cloud.tencent.com/document/product/583/123457)
- [TencentDB PG SSL设置（需确认CloudBase实例适用性）](https://cloud.tencent.com/document/product/409/67850)
- [TencentDB PG账号管理（需确认CloudBase实例适用性）](https://cloud.tencent.com/document/product/409/107909)
- [CloudBase PG身份与数据库角色边界](https://docs.cloudbase.net/authentication-v2/auth/auth-pg)
