# LSNU 并发与监控收尾结果

2026-11-29，环境 `sports-project-dev-d0c0vbf2ec085`，上海。用户授权继续处理并发与监控，并明确选择沿用系统预设通知模板；真机验收由用户决定不再要求，记录为未执行，不算已通过。

## 已实际完成

创建、启用并逐条绑定核验 **7 条指标告警**，另新增 **1 条应用日志告警**。原有 PostgreSQL 默认策略没有修改，未更新业务代码、数据库结构或扩大角色权限。

通知使用已确认的 `notice-w695cox4`（系统预设通知模板），短信＋邮件，原有 1 名接收人；没有添加新联系人、回调地址或通知渠道。

| 策略 | ID | 条件（满足任一项） |
| --- | --- | --- |
| LSNU-PG-warning | policy-oa84f44o | 连接数≥40、CPU≥80%、内存≥85%、空间≥80%持续5分钟；等待超过5秒的会话数≥1持续2分钟 |
| LSNU-PG-critical | policy-w6mi3zux | 连接数≥60、CPU≥95%、内存≥95%、空间≥90%持续2分钟 |
| LSNU-SCF-auth | policy-5x3wtwtb | 错误、限流、超时或内存超限次数≥1；耗时≥24000ms持续2分钟 |
| LSNU-SCF-appointment | policy-uyx3t0y9 | 同上 |
| LSNU-SCF-checkin | policy-76caviqz | 同上 |
| LSNU-SCF-fitness | policy-9zd122ig | 同上 |
| LSNU-SCF-admin | policy-jz1048d9 | 错误、限流、超时或内存超限次数≥1；耗时≥96000ms持续2分钟 |

数据库绑定使用 `resourceId=postgres-3wcf5w26`、真实实例 `uid=438266`；函数绑定到目标环境命名空间下各函数的 `$LATEST` 版本。绑定读回均为一个对象、维度完整且未屏蔽。采样周期60秒，同一指标告警通知间隔3600秒。Duration 为平台聚合指标，不保证每一个单独慢请求都会触发。

新开通环境日志资源，日志保存7天、按量计费。平台自动补齐五个现有函数的 CLS 绑定；逐个读取确认后均直接复用，没有重新部署代码或手动改动函数环境变量、VPC、内存、超时、执行角色。

日志集 `e3700acd-e4a5-4249-a0bd-469536337cb6`，主题 `17197937-784f-4e1e-b17a-2c1bc654d821`。固定无凭据身份请求产生的 `UNAUTHENTICATED` 脱敏日志已检索到。应用日志告警 ID 为 `alarm-4515c11b-367d-4fad-b7c4-42e47b92820f`，每分钟检查最近5分钟以下查询，计数>0触发，60分钟通知间隔，同样使用既有通知模板：

```sql
event:cloud_request AND code:(INTERNAL_ERROR OR BACKEND_NOT_CONFIGURED OR AUTH_SERVICE_UNAVAILABLE)
| SELECT count(*) AS error_count
```

该查询已实际执行成功、当前结果为0；正向的身份拒绝日志计数为1，证明日志有进入，不将“没有错误”误读成“没有日志”。此规则补上 HTTP200 成功返回但业务 envelope 内为异常的监控盲区。未向日志写入请求体、密码、Token、数据库连接串或预约凭证。

日志使用会消耗资源点，写入量和保存时长决定实际费用；本轮没有购买日志资源包或修改套餐。官方计费见文末来源。

## 通知链路验证

单独创建 `LSNU-notification-selfcheck`，绑定同一数据库，用正常连接指标触发告警。没有制造数据库故障、伪造业务错误或修改正式策略阈值。

- 自测策略：`policy-pvluv7y6`。
- 告警记录：`8484305a-f218-4232-9ddb-e756c3d00365`；平台状态 ALARM，NoticeWays 为 SMS/EMAIL，接收人1名，ShieldFlag=0。
- 完成后已停用，读回 `Enable=0`，请求 `e29ad85c-77a0-4448-ae19-310822d6ed77`。
- 证据仅证明平台触发和渠道选择，不证明手机或邮件终端已实际送达；没有要求用户人工验收收信。
- 自测策略保留为禁用状态，未执行资源删除。正常7条指标规则和应用日志规则保持启用。

## 并发配额仍有平台阻断

`PutReservedConcurrencyConfig(auth,512MB)` 仍返回 `FailedOperation.UpdateFunctionConfiguration`。日志资源从不存在到正常绑定后仅再复核一次，错误不变；因此不能把日志缺失认定为配额失败的根因。最终五个函数 `GetReservedConcurrencyConfig.ReservedMem` 均为 null，不能解释为已配置目标上限，也不表示零并发。

具体参数、调用身份和本轮 RequestId 已整理到 [技术支持材料](concurrency-support-request-2026-11-29.md)。未代用户发送工单或扩大 CAM 策略，未购买预置并发作为替代。

保留每实例 `pg.Pool max=2`。计划实例数2/3/2/2/1对应稳态20连接；双倍部署交叠加10管理预留，预算50连接。告警40/60是保守观察阈值；2048是 PostgreSQL 配置上限，不能当作1核/2GiB的安全业务容量。配额没生效时，总实例数与总连接数仍可能超过计划；告警不能代替硬限制，正式开放预约前必须解决。

## 资源点费用检查：已核对，未伪报自动配置

当前账期2026-11-26至2026-12-26，套餐330000点。只读账单报告已用19147.36点，约5.8%；用量可能延迟。按现有数据库352点/小时估算，账期剩余数据库消耗约231222点，扣除已报告用量后约剩79631点供其他用量和未上报消耗使用；这是估算，不是费用承诺。

新增可执行只读检查 `cloudfunctions/scripts/check-credit-budget.cjs`，80%/90%/95%对应264000/297000/313500点；已实际调用官方账期与用量接口并输出快照，详见 `credit-budget-result-2026-11-29.json`。它没有自动调度或发送通知。

官方资源点 FAQ 说明余额低于10%时有系统邮件及控制台预警。但本轮未读取到该通知配置或完成送达验证；公开接口索引和告警指标中也未找到可直接设置资源点80%/95%预警的入口。因此 **80%/95%自定义自动费用预警仍未配置**，不把旧配额制资源的80%/90%通知规则套用于资源点套餐。若需自定义自动通知，需要另行确认并落实受支持的定时用量检查与通知方案；本轮没有擅自新增定时业务函数、订阅自动化或改变超额计费开关。

## 验证与记录

配置与结果：`cloudfunctions/deployment/monitoring-plan.json`、`docs/monitoring-policies-result-2026-11-29.json`。本地检查脚本语法通过，真实云 API 的配置、绑定、告警历史和日志查询已复核；没有重跑已通过的业务回归、导入正式数据或发布小程序。

用户已取消进一步真机验收要求，仅保留未执行事实，不阻断其他功能准备。并发硬上限和自定义费用自动预警的未完成项仍保留。

官方来源：[设置最大独占配额](https://cloud.tencent.com/document/product/583/51245)、[创建告警策略](https://cloud.tencent.com/document/api/248/51287)、[云函数监控指标](https://cloud.tencent.com/document/product/248/45130)、[CLS应用日志告警](https://cloud.tencent.com/document/product/614/56466)、[资源点计费FAQ](https://docs.cloudbase.net/quick-start/resource-point)、[CloudBase计费概述](https://cloud.tencent.com/document/product/876/127357)。
