# 第一阶段实际执行记录：私网诊断函数创建受阻

> **最新进展：VPC与Auth出站已实测通过。** 实际VPC为vpc-i67z5qxy（子网和PG实例API双重确认）。用户另行授权临时函数普通公网出站后，Auth HTTPS在480ms返回预期401；私网TCP通过，PG入口仍拒绝TLS，SELECT跳过。以下旧记录保留，最新证据见文末“普通公网出站获批后的Auth复测”。

目标环境 sports-project-dev-d0c0vbf2ec085，ap-shanghai；函数 sports-private-net-probe，Nodejs20.19、Event、index.main、30秒；VPC vpc-i67z5gxv / subnet-67t75gsb。用户已授权创建、调用和清理本次诊断函数，数据库迁移和正式部署仍须另行确认。

## 实际执行

1. 创建前查询函数列表，结果0个；平台扩展OPA策略读回为空。没有更改用户/平台授权策略。
2. 本地完成诊断包校验并打包，仅包含诊断入口、现有连接工厂/固定SELECT脚本及锁定pg依赖；无环境文件、私钥或业务入口。直接ZIP入口被远程插件以cloud mode限制拒绝，随后使用插件指定的两段式上传。
3. 通过预签名PUT上传诊断包，HTTP200。未向包中注入数据库密码或平台Token。上传文件167581字节。
4. 使用返回的COS三元组向manageFunctions(createFunction)提交创建，真实云端创建失败：

```text
ResourceNotFound.Vpc
未找到指定的Vpc，请创建后再试。
SCF RequestId: c1c28802-ab9b-4cd6-b780-d7b1714efe8d
CloudBase RequestId: 50db4408-55b0-4640-8bf2-18551917c3fb
```

没有按错误提示创建新VPC，没有更换地域或去掉VPC重试。失败原因尚不能定为VPC确实不存在：也可能涉及当前身份的可见范围/平台托管网络边界或调用地域，需要有可用网络查询权限的路径核实。

5. 随后查询函数列表仍0个，requestId=31af6efd-3dd7-4266-aec5-9e79b539be24，确认未留下本次函数。没有调用函数，执行调用次数0。
6. 只读查询指定子网与VPC都返回AuthFailure.TokenFailure / invalid token。requestId分别59feffe4-5844-4eaa-a3cc-a12170b02566、e8b9237c-6ca3-4ccd-b491-72e8e4fb5ddb。此前同类错误已有重试记录，本轮不重复循环。
7. 环境读回地域ap-shanghai、函数Namespace正确、DEDICATED；STS仍为临时联合身份TCB-CAPI-Configured-apikey-secret-temp。上述控制面读回正常不等于VPC接口凭据有效。

## 验证结论

| 项目 | 结果 |
| --- | --- |
| 私网TCP | 未执行，函数未创建 |
| TLS协商/证书 | 未执行，不能报告支持或不支持 |
| 固定SELECT/pg.Pool | 未执行，无凭据也未创建函数 |
| 函数路径Auth HTTPS | 未执行；不能用控制面Auth配置读取代替 |
| 数据库公网、TLS配置、安全组 | 未改动 |
| 数据库迁移/业务函数/网关/Web/小程序发布 | 均未执行 |

本次不能进入迁移阶段。仅暂停依赖私网连接的发布链路，不重新评估方案B或改造RPC。

## 清理与残留

- 临时函数：不存在，无需删除；没有新建路由、NAT、EIP、安全组或预置并发。
- **仍有一个本次上传的ZIP对象待清理**：
  - COS桶：7370-sports-project-dev-d0c0vbf2ec085-1318275899
  - key：fnzip-upload/1795762359-1ff5e6ed0408a5e8/code.zip
  - 167581字节，ETag b2a954488afa36f0456dbb0cf6fe6057
  - queryStorage(info)已确认存在。远程插件没有manageStorage删除入口，本地插件此前未登录；当前通道无法完成删除。不能用静态托管删除工具处理该云存储对象。
- 可由具备该桶对象删除权限的已登录本地插件或控制台，仅删除上述精确key；用户清理授权已存在，不需重复询问。不得删除整个前缀、桶、其他文件或修改生命周期规则。未声称清理已完成。
- 未发生函数运行用量；可能产生少量上传请求及对象存储费用，不将之前最多3次调用的估算当作本次实际账单。

## 恢复条件

需要可正常读取上海VPC/子网的有效凭据，核对当前部署身份是否能选择该VPC，以及它是否为可供SCF绑定的客户网络。也可由用户在同账号、上海地域的云函数网络选择器中核实；不通过无VPC部署绕过。

网络可见性修复后沿用已批准配置再次创建诊断函数；授权仍有效。证书和专用测试账号需安全提供后才能完成SELECT，禁止关闭校验、公开数据库或自动重置密码。第一阶段通过后，再提交0001–0005的具体迁移写入清单供确认。

## 刷新授权后的实际结果

1. 本地插件通过用户浏览器设备授权，auth_status=READY、credential_scope=account、地域ap-shanghai，自动绑定目标环境。新STS：AccountId=100031422248，UserId/PrincipalId=100055675442，CAMUser，Arn=qcs::sts:100031422248:federated-user/100055675442；RequestId=38de54f0-19a3-4fde-baf1-499e87eb5c0b。所属主账号与旧远程身份相同，具体联合身份不同。
2. VPC旧输入vpc-i67z5gxv查询成功但0条（RequestId=5b47f24c-4205-404f-b3a7-7796943fd874）；指定子网查询成功，返回VpcId=vpc-i67z5qxy、172.17.0.0/20、ap-shanghai-4（RequestId=445cd7fb-3720-4387-adbb-51c795407d21）。
3. 以实际ID查询VPC成功：vpc-i67z5qxy、172.17.0.0/16（RequestId=6a9bde4b-9399-4ce8-bf46-1d579a352c00）。PG实例详情也返回同一VPC与子网，1核/2GiB/20GB、running、17.11、172.17.0.12:5432；RequestId=5393bab3-9790-4485-9089-dd066d980dc2。实际ID差异是创建参数错误，不是需要创建新网络；本轮没有修改PG网络。
4. 使用本地manageFunctions(createFunction)、functionRootPath=cloudfunctions/dist，VpcId更正为vpc-i67z5qxy，子网不变；创建成功RequestId=d33f0938-6589-47bd-8d5a-f427eb1306e0。读回Active、Nodejs20.19、256MB、30秒、index.main、Event，Namespace为目标EnvId、Cluster=ap-shanghai-tcb-cube-1、Role=TCB_QcsRole；VpcConfig实际VPC/子网一致。公网出站默认DISABLE，固定IP关闭，无触发器、无CLS日志对。
5. 自动审批拒绝PutReservedConcurrencyConfig(256MB)，认为超出临时函数范围；未执行、未绕过，实际仅顺序调用。自动审批另拒绝UpdateFunctionConfiguration(PublicNetStatus=ENABLE,EipStatus=DISABLE)，认为公网出站需单独授权；未执行、未绕过。普通公网出站与数据库公网访问不同，后续如需验证Auth必须另行明确确认。
6. 只调用一次诊断函数，未配置数据库密码/CA、未发送Token，RequestId=5a9ef6b6-227a-47c2-9623-4cf47780b9bf；云上实际Node=v20.19.3。

```json
{
  "success": false,
  "nodeVersion": "v20.19.3",
  "transport": {
    "success": false,
    "tcpConnected": true,
    "sslSupported": false,
    "code": "PG_SSL_UNSUPPORTED",
    "durationMs": 330
  },
  "auth": { "success": false, "code": "PROBE_FAILED", "durationMs": 8002 },
  "select": { "success": false, "skipped": true, "code": "DATABASE_CREDENTIALS_NOT_CONFIGURED" },
  "durationMs": 8002
}
```

平台Duration=8006ms，BillDuration=8100ms、256MB，函数执行成功返回结构化诊断结果，不等于连接验收成功。TCP已建立，SSLRequest收到明确不支持响应；没有TLS降级、数据库登录或SQL。Auth失败发生在公网出站关闭的配置下，记录到8秒失败，但不能仅凭通用错误码证明具体DNS/TCP失败原因；没有完成认证业务验收。

下一阻断是PG入口TLS不支持，以及尚无受限测试账号。开启实例SSL/获取CA（可能影响连接，需确认维护风险）、测试账号准备、临时函数普通HTTPS出站均另行列清单确认。不得用ssl=false或rejectUnauthorized=false继续。未开始迁移准备或任何正式部署。

### 本轮清理状态

临时函数已成功删除，RequestId=36ce08db-f60a-466d-9302-7d3856988879；再查询函数列表0个，RequestId=8f028f40-182a-45f5-8c25-d912fe3dbba9。没有遗留该诊断函数、路由或触发器。

旧ZIP删除请求两次被插件宿主确认等待45秒超时，均executed=false，尚未删除。该问题不是腾讯云权限拒绝，不通过改宿主确认配置或换工具绕过。当前明确待清理的对象仍是前文所列fnzip-upload/1795762359-1ff5e6ed0408a5e8/code.zip；可由用户在控制台精确删除该文件，禁止删除整个桶/前缀。SDK部署内部临时代码产物未返回可核对的对象key，不猜测删除其他对象。此次没有配置CLS主题；平台既有系统日志不按共享资源删除。

## 普通公网出站获批后的Auth复测

用户在收到明确公网出站确认问题后回复“允许”。本轮只授权临时诊断函数普通公网出站，不包含启用PG SSL、数据库账号准备、迁移或正式部署；不重试已被拒绝的并发配额设置。

1. 本地auth READY、ap-shanghai、目标环境匹配；创建前函数0个。
2. 用已核验VPC vpc-i67z5qxy、子网subnet-67t75gsb重新创建同名Event Function，Nodejs20.19、256MB、30秒。创建RequestId=e6fece4d-3e11-4fe7-a7b3-48a0c23e62f3。
3. tcb/UpdateFunctionConfiguration，仅修改该临时函数PublicNetConfig={PublicNetStatus:ENABLE,EipConfig:{EipStatus:DISABLE}}；RequestId=3783daaa-cbb8-4e90-a434-be485511183a。没有修改数据库公网或VPC/子网，没有NAT/EIP购买。
4. 等待Updating结束，读回Active、普通出站ENABLE、EIP DISABLE、VPC/子网不变；详情RequestId=0a44a073-d0b3-47a5-bce5-4bffaf10d2a1。
5. 仅调用一次，RequestId=42755fbf-5c95-49c1-9166-4d48b1bb185c，实际Node=v20.19.3；平台运行487ms、计费500ms、256MB。

```json
{
  "success": false,
  "transport": {
    "success": false,
    "tcpConnected": true,
    "sslSupported": false,
    "code": "PG_SSL_UNSUPPORTED",
    "durationMs": 375
  },
  "auth": {
    "success": true,
    "httpsReachable": true,
    "status": 401,
    "expectedUnauthenticated": true,
    "loginVerified": false,
    "durationMs": 480
  },
  "select": { "success": false, "skipped": true, "code": "DATABASE_CREDENTIALS_NOT_CONFIGURED" },
  "durationMs": 480
}
```

结论：该环境的函数可同时保持VPC私网TCP和平台普通公网HTTPS出站，无需在本次测试中新购NAT/EIP。401仅证明固定Auth入口可达且HTTPS证书校验通过，不证明登录、刷新或账号管理权限正确。固定PG入口仍明确不支持SSL协商；未发送数据库登录凭据、未执行SQL，整体连接验收未通过。下一阻断仍为数据库TLS及受限测试账号，不开始迁移准备。

本轮删除临时函数时，插件宿主确认等待45秒超时，返回executed=false（manageFunctions.deleteFunction）。**该次临时函数仍存在，不能声称已清理。** 没有改用其他删除通道或关闭确认机制；随后撤销本次临时公网出站配置，以减少等待清理期间的访问范围。用户可在控制台仅删除sports-private-net-probe，或恢复宿主删除确认交互后再清理；不删除其他函数或资源。旧ZIP宿主确认超时的残留状态不因本轮Auth通过而改变。

撤销公网出站RequestId=f9278245-25fd-485e-b876-480a2d6f0d6b。等待配置收敛后读回Active、PublicNetStatus=DISABLE、EipStatus=DISABLE，RequestId=b9749529-80e7-4353-9475-7d888908775b。没有新建公开路由或触发器。

用户随后已在控制台删除临时函数。本轮只读查询函数列表0个，RequestId=73d2aaa6-404b-4228-8acb-cfcfc090e7ab，确认诊断函数清理完成。SSL能力及证书获取路径的后续核查见[SSL评估记录](postgres-ssl-assessment-2026-11-27.md)；未据此直接开启SSL。
