# 临时私网诊断：前置检查及待批准操作

> 后续已获创建/调用/清理授权；实际API确认VPC为 **vpc-i67z5qxy**，与此前输入不同。已完成一次调用，TCP连通、PG入口不支持TLS；完整结果及清理状态见 [执行记录](private-probe-result-2026-11-27.md)。本文件保留原审批方案，不能把其中历史“未执行”视为最新状态。

2026-11-27，本轮仅执行本地准备和云端控制面只读查询，未创建临时函数、调整网络或连接数据库。

## 前置结果

- 环境NORMAL、DEDICATED，上海，现有函数0个。用户截图提供的网络目标仍为vpc-i67z5gxv/subnet-67t75gsb、172.17.0.12:5432，数据库公网关闭。
- STS返回临时联合身份（CAMUser、TCB-CAPI-Configured-apikey-secret-temp），不能等同于具备任意CAM/PG/VPC权限的主账号。
- postgres:DescribeDBInstanceAttribute被拒，requestId=75829711-0fb5-4d50-881f-5b9116918613。不能读取当前SSL/账号/安全组管理详情，也不能证明有函数创建权限。
- vpc:DescribeSubnets返回AuthFailure.TokenFailure，依工具指引重试一次后仍失败，第二次requestId=be1c3245-e561-4071-af3c-7cf818cc3e89。该错误不是已经确认的VPC权限拒绝；子网归属、路由/ACL、安全组仍未独立核验。不解绑、不反复重连或扩大授权来猜测。
- 本机只有.env.example、.env.migration.example；进程DATABASE_URL、PGSSLROOTCERT、PG_TLS_SERVERNAME未配置。本轮仅检查存在性，未读取密码。没有可供TCP登录的测试凭据，也没有已提供的可信私有CA。
- Auth用户名密码开启，其余登录方式关闭。Auth默认地址来自现有backend/runtime.ts，不需要凭据即可准备GET user/me链路测试。
- 用户OPA策略authz.user.rego读回为空；这不证明函数的有效调用权限，也不代表平台扩展策略为空。创建前还须核实实际管理调用入口和有效权限，不写环境全局策略。
- 官方支持Nodejs20.19；本机为v24.11.1，不能将本地语法检查当作云上Node20实测。

## 本地可审阅产物

- diagnostics/private-net-probe/index.cjs：固定目标、忽略event/context；仅TCP连接和PG SSLRequest，收到S才尝试校验TLS，不发送数据库登录信息。SSLRequest不是明文登录；收到N立即断开，绝不回退到明文查询。
- 脚本默认使用Node可信根，提供PGSSLROOTCERT时使用可信CA；始终rejectUnauthorized=true。无私有CA时可能证书校验失败，这是有效失败结果，不是跳过校验的理由。PG_TLS_SERVERNAME须来自实际证书与端点核验，不随意填写。
- Auth仅GET固定user/me，无Token/密码、不读取返回体；401/403说明HTTPS链路可达，不能证明登录流程正常。
- SELECT仅在TLS通过且配置DATABASE_URL时调用已有verify-private-pg.cjs；保留原连接工厂max=2。无凭据则明确skipped，整体验证不算成功。
- 每阶段返回耗时及脱敏错误码；不返回错误原文、stack、请求体、响应体、连接串或环境变量。记录Node版本、TLS协议及公开证书指纹。
- package-private-probe.cjs复制现有连接工厂、错误处理及SELECT脚本，保留pg依赖锁；不打包业务代码、迁移、Auth SDK、环境文件、私钥。
- 本地已通过语法检查、TLS不安全配置在网络调用前被拒绝的最小验证、错误码脱敏验证；锁文件通过npm ci --dry-run --ignore-scripts --offline检查（没有安装依赖或运行云端测试）。

## 拟申请的操作（尚未执行）

1. **先补齐读取条件**：修复插件VPC临时凭据问题并核验网络现状；PostgreSQL详情需具备该实例只读权限的账号级连接，或用户在控制台提供安全组规则和SSL状态/证书公开信息。暂不修改任何策略、不使用高权限数据库凭据。
2. 条件可核验后，创建唯一临时Event Function **sports-private-net-probe**，Nodejs20.19、index.main、256MB、30秒，绑定指定VPC/子网。最大并发/实例限制目标1，必须通过平台实际支持的配置接口设置并读回，不能把HTTP单实例多并发字段当Event实例上限。按顺序人工调用最多3次，不设置定时器、网关路由、预置并发或固定公网IP。不授匿名调用，不变更环境全局OPA策略；若现有调用策略允许普通客户端调用，需先提交限制该函数访问的具体方案再创建。
3. 首轮可只装无数据库凭据的诊断包，测TCP、TLS及Auth；不声称完成SELECT。只在现有网络规则允许的前提下执行，不自动关联/新增安全组或NAT；网络失败就记录并停止。
4. 需要SELECT时，由用户安全配置专用测试/受限账号及可信CA，另确认配置更新；不重置现有密码、不使用数据库所有者作为正式运行账号。证书/账号准备若需云端写入，另列清单。不得把密码粘贴到聊天。
5. 测试结束，先将脱敏结果保存到本地，再删除这次创建的函数，并读回确认不存在；不删除已有函数、数据库、网关或托管文件。部署若产生代码上传对象，记录精确对象key，仅删除本次可确认归属的对象；未知对象不删。平台自动生成的日志可能仍按保留期计费，不删除共享CLS资源，残留情况单独报告。

本轮用户要求“如需创建临时资源……列出具体操作与费用后单独确认”，因此以上内容是待批准方案，不因诊断原则已授权而直接创建。清理本次新建临时函数已属于用户明确要求；无需在测试后重复询问是否删除它。

## 增量费用估算与边界

256MB×30秒×3次=22.5GBs。按云函数0.11108点/GBs、13.3点/万次，执行及调用约 **2.5033资源点**（参考折算约0.0025元，优先抵扣套餐点）。

另计Auth调用、代码上传/存储、外网出流量及日志；这是估算，不是账单硬上限。以小包、少量日志、不返回响应体为前提，首轮计划控制在 **10资源点内**；不得通过加购/NAT/EIP来满足此估计，不自动重试超出3次。实际平台计费最小粒度、日志留存及上传对象残留以账单为准。数据库既有持续运行费用不计作本次新增函数费用；不改变现有规格。

官方依据：[函数配置](https://docs.cloudbase.net/cli-v1/functions/configs)、[计费说明](https://cloud.tencent.com/document/product/876/127357)、[子网查询](https://cloud.tencent.com/document/api/215/15784)。
