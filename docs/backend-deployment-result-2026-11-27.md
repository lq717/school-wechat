# LSNU 业务函数部署结果与并发配额阻断

> 2026-11-28 最新更新：用户授权使用默认并发完成 HTTP 联调，五条路由已创建，23项检查通过，见 [网关结果](http-gateway-result-2026-11-28.md)。最大独占配额只保留为上线前待办，不再是网关联调阻断。

> 2026-11-28 更新：按用户明确要求，最大独占配额改为上线前待办，不再阻断默认并发下的 HTTP 网关联调。五个函数再次调用及配置核验通过；网关写入等待新的路由/鉴权清单确认，见 [本轮清单](http-gateway-approval-2026-11-28.md)。下文保留此前暂停决策作为历史记录。

2026-11-27。用户确认按五函数、受限运行凭据、并发限制、Auth 出站及网关清单推进。环境 sports-project-dev-d0c0vbf2ec085 / ap-shanghai；学校乐山师范学院，SCHOOL_SCOPE=LSNU。

## 已部署

| 函数 | 状态 | 内存 MB | 超时秒 | 创建 RequestId |
| --- | --- | --- | --- | --- |
| auth | Active | 256 | 30 | 1fb35a44-7237-402a-81fc-ea309dd9b0bc |
| appointment | Active | 256 | 30 | d17c19f9-1aec-48a0-bf17-e71076ca06f9 |
| checkin | Active | 256 | 30 | 96486257-fbc6-44cc-9671-22b25a686a9b |
| fitness | Active | 256 | 30 | 8f49edf9-af88-48a7-9761-63a04c5945c2 |
| admin | Active | 512 | 120 | da9ce805-93ee-4609-a1da-a47c9a37f084 |

全部 Event / Nodejs20.19 / index.main，使用 vpc-i67z5qxy、subnet-67t75gsb。已配置普通公网出站访问 Auth，EIP 关闭，无 NAT/预置实例购买，数据库仍只使用原私网地址。

已通过官方 SDK 在本机解密配置、经 HTTPS 注入五个函数。正式运行仅 sports_app；不包含 sports_migrator 或 sports_superadmin。严格 TLS、池 max=2、公开 CA、SCHOOL_SCOPE=LSNU、固定微信 AppID 及独立 CREDENTIAL_KEY 均保留。云端环境变量与本机期望值逐项比较全部一致，比较在进程内完成，未输出秘密。没有将凭据写入代码包或前端。

配置写入 RequestId：auth=58707cb0-b3a8-45f8-8413-51e9cccd5cbc；appointment=43c4db81-1387-4cbb-bb37-9e3df98aabfa；checkin=a4b15f59-40de-402a-8608-d8cc76e8d569；fitness=c82c712b-186f-411a-b297-8a5ff853e504；admin=e2b08419-3027-4c34-a9cd-e68938be116f。

逐项配置比对 RequestId：auth=ba2f6103-a2f0-4c2a-a0e4-759f6c0118ee；appointment=c2a49363-4fda-4b27-ba51-dd3fe0ccff9f；checkin=fe617220-bd03-455b-83ce-1be384f74d9c；fitness=ea2ae5f6-7ffa-4c95-99ee-bfd946fce7df；admin=126761e2-bf1e-4911-b484-ec0c6d3e5eab。

## 冒烟验证

使用原生受控云函数调用，不是公网网关测试；没有创建管理员、平台用户、学生、场次或预约。

| 验证 | 结果 | FunctionRequestId |
| --- | --- | --- |
| auth 未登录 | UNAUTHENTICATED | 50426615-3948-418b-858d-3a5c8fc0ae4e |
| appointment 未登录 | UNAUTHENTICATED | 64b441a1-a1f3-4107-8252-1f15ce6ce559 |
| checkin 未登录 | UNAUTHENTICATED | 167102ba-f836-4160-b7a1-80415502694f |
| fitness 未登录 | UNAUTHENTICATED | 553549b9-c330-4c08-9a8d-8e1169c54dbd |
| admin 未登录 | UNAUTHENTICATED | fe86e72c-5e10-4f7a-aa89-280709c7f3cf |
| 无效测试凭证校验 | Auth 返回登录失效，证明业务函数 HTTPS 可达平台认证服务；262ms | 98fec3c1-46d4-4018-b9d9-64e26e78720c |
| 构造 HTTP GET 事件 | 返回405 / INVALID_ARGUMENT | ca5b2685-5778-4727-9da0-a885082ee4af |
| 构造错误 JSON POST | 返回业务 INVALID_ARGUMENT | 0a9b0c8d-ec18-4433-8c65-40b26ab24d5b |
| 构造 OPTIONS 事件 | 返回204 | a9de2ea8-2bed-4200-8ad4-34da9ad0e5a2 |

构造 HTTP 事件仅验证函数分支，不能当作实际网关转发或浏览器 CORS 验收。未登录拒绝发生在业务 SQL 前，不能将这组调用当作五个业务函数真实 PG 写入或事务测试。此前迁移函数已独立验证同一 sports_app 私网 TLS 和权限，但登录后的完整业务联调仍待初始化账号。

只读回查 accounts/students/bookings/sessions 数量均为0。没有改写既有业务 SQL、事务和幂等实现。

## 当前阻断：最大独占配额

不推断为 VPC、TLS 或代码包失败。这些配置与基本运行已通过。以下是可交给腾讯云技术支持的最小复现材料（不包含密码或 Token）。

接口：https://scf.tencentcloudapi.com，Action=PutReservedConcurrencyConfig，Version=2018-04-16，X-TC-Region=ap-shanghai。

```json
{
  "FunctionName": "auth",
  "Namespace": "sports-project-dev-d0c0vbf2ec085",
  "ReservedConcurrencyMem": 512
}
```

本地 CloudBase 插件首调返回“服务处理出错”。函数 Active 后，使用现有官方 SDK 同一接口、同一参数再核验一次，失败码 FailedOperation.UpdateFunctionConfiguration，RequestId=5eae9ab8-ded1-45a4-a0f0-6eba58602b23。没有连续重复写入其他函数、没有增大配额、没有改用预置并发。

GetReservedConcurrencyConfig 读回 ReservedMem=null，RequestId=a60e3719-bb3e-471d-ba8d-09d62e0ad869。函数列表将五个函数 ReservedConcurrencyMem 均显示为0（未配置），不代表函数被限制为零并发，实际受账号/命名空间共享配额约束。

GetAccount 返回账号并发内存128000MB、已分配0、实际限制128000MB；目标命名空间 ConcurrentExecutions=1000。RequestId=2613343b-be41-4879-ae83-8727db542bcb。不能简单解释为512MB申请耗尽账号配额，但也没有证据认定具体服务端故障原因或此函数后端一定不支持；需要平台确认失败原因与支持的设置路径。

调用身份 STS 读回 AccountId=100031422248、PrincipalId/UserId=100055675442、Arn=qcs::sts:100031422248:federated-user/100055675442，RequestId=0604ac99-f2d6-406a-8280-a579c8346ed6。函数均在正确命名空间，列表 RequestId=7c89a2e8-ae96-4052-b403-3dc615bb4b21。

拟定目标配额：auth512、appointment768、checkin512、fitness512、admin512 MB。必须先成功设置并读回，再开放网关。规划中的20个稳态/50个交叠及预留连接预算目前仅为目标，不是已生效的云端扩容上限。deployment-preflight.cjs 已增加实际配额读回检查，避免把目标预算误报成可上线。

官方依据：[设置最大独占配额](https://cloud.tencent.com/document/product/583/51245)、[获取配额](https://cloud.tencent.com/document/product/583/51247)、[获取账号配额](https://cloud.tencent.com/document/product/583/53437)。

## 暂停范围与后续

本轮新增本地预检测试覆盖“目标连接预算不能代替云端并发上限实际读回”，连接配置与预检相关测试5/5通过。未改写或重新部署业务事务代码。

只暂停受配额阻断影响的网关开放及公网/浏览器联调。HTTPSERVICE 默认域名下五条业务路由仍不存在，查询 RequestId=b5328395-cc5b-41e6-b493-25ef18c5e891；已有静态托管和存储根路由保留。没有更改应用架构或重新迁移数据库。

请在腾讯云控制台核对该 CloudBase 函数是否可设置表述为“最大独占配额”的上限；如果同样失败或没有入口，可向技术支持提供本文件的请求参数和 RequestId。不是“预置并发”或“单实例多并发”。平台明确后，继续在已授权范围内配置五个上限、读回、添加五条路由并测试 CORS/认证拒绝。

尚未完成：正式登录/业务写入/真实PG并发联调、执行角色用户管理权限验收、CLS/费用预警通知绑定、管理员初始化、Web上传、小程序接入。sports-db-migrate-once 仍因既有插件删除确认超时保留，无数据库凭据且禁用；本轮没有换接口绕过删除确认。
