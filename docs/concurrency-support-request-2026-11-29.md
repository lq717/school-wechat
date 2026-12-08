# CloudBase 函数最大独占配额失败排查材料

仅准备技术支持材料，未代用户提交工单、发送消息或扩大 CAM 权限。

- 环境/命名空间：sports-project-dev-d0c0vbf2ec085
- 地域：ap-shanghai
- 腾讯云主账号：100031422248；AppID：1318275899
- 实际调用身份：CAMRole，TCB_QcsRole；STS Arn：qcs::sts:100031422248:assumed-role/4611686018450694953，PrincipalId：100005695386
- 接口：scf.tencentcloudapi.com，2018-04-16，PutReservedConcurrencyConfig
- 参数：FunctionName=auth，Namespace=sports-project-dev-d0c0vbf2ec085，ReservedConcurrencyMem=512
- 失败：FailedOperation.UpdateFunctionConfiguration
- 本轮首次 RequestId：6748c301-f9b0-40ed-9381-b76cea89b617
- 本轮日志服务开通后单次复核 RequestId：f59559bf-8615-48af-8425-75fba4474383，结果相同
- 历史 RequestId：5eae9ab8-ded1-45a4-a0f0-6eba58602b23
- GetReservedConcurrencyConfig 仍为 ReservedMem=null（请求 fe6f9c6c-eea6-4415-95b1-062e6c9e7788）。null 不表示函数被设为零并发。

函数为 Event / Nodejs20.19，auth 内存256MB，Active。五个业务函数真实调用和少量并发功能验收已通过。原日志资源未开通；本轮开通后平台已自动将五个函数连接到本环境 CLS，绑定已核验，未改代码、网络、执行角色或密钥。日志条件变化后仅复核一次配额接口，失败保持相同，因此不能认定日志缺失是此错误的根因。

请求协助确认：此 CloudBase PG 环境的 Event 函数是否支持上述 SCF 配额接口；若支持，请按 RequestId 追踪 UpdateFunctionConfiguration 内部失败原因；若不支持，请提供有公开文档、适用于现有 CloudBase 函数的等价并发上限配置入口。不要建议购买预置并发来代替最大并发上限。

拟定上限（尚未生效）：auth512MB、appointment768MB、checkin512MB、fitness512MB、admin512MB，对应256MB/512MB现有内存下最多2/3/2/2/1个执行实例。pg.Pool 每实例 max=2，目标稳态20连接；按双倍部署交叠加10管理预留，预算50连接。实际云端上限未设成功，不能把50当成有效硬限制。现有告警仅提供观察与通知，不限流。

未停用函数、未开放数据库公网、未降低 TLS 验证、未更改业务权限或角色策略。不得将密码、Token、临时密钥或完整环境变量附于工单。
