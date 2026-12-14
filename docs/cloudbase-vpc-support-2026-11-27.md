# CloudBase VPC 调用链核查记录

> 后续核验已解决创建阻断：本地账号级登录成功，子网和数据库API均返回实际VPC **vpc-i67z5qxy**，与先前输入vpc-i67z5gxv不同。更正函数绑定后创建成功并完成一次诊断；最新结果见 [诊断结果](private-probe-result-2026-11-27.md)。下文保留刷新前证据，不代表当前仍在等待登录。

最终读回临时函数已删除、列表0个。TCP成功，PG入口明确拒绝TLS；Auth未通过，SELECT未执行。没有触发新的ResourceNotFound.Vpc，因此无需再使用错误ID重现或提交新的创建失败工单。

仅供本项目负责人及腾讯云技术支持排查；不含SecretId、SecretKey、Token、签名URL、数据库密码或代码包正文。没有向任何外部人员发送此报告。

## 已确认事实

用户通过腾讯云控制台确认：ap-shanghai，VPC vpc-i67z5gxv（172.17.0.0/16），子网 subnet-67t75gsb（172.17.0.0/20，上海四区），PG172.17.0.12:5432。**资源真实存在，不将ResourceNotFound.Vpc解释为资源不存在。** 本轮没有创建VPC、修改数据库网络或放开公网/TLS。

远程插件环境读回ap-shanghai，Functions[].Namespace=sports-project-dev-d0c0vbf2ec085。此前创建函数失败后函数列表为0个。已上传的诊断ZIP仍待精确清理，见private-probe-result-2026-11-27.md。

## 凭据与刷新状态

- 远程STS再次查询成功：Type=CAMUser；AccountId=100031422248；PrincipalId=4611686018450694953；UserId=4611686018450694953:TCB-CAPI-Configured-apikey-secret-temp；Arn=qcs::sts:100031422248:federated-user/4611686018450694953；本轮RequestId=ab08650a-faf3-4293-aa0f-6d0c11ead917。
- 这是临时联合身份，不等于控制台登录者，也不等于TCB_QcsRole。需要新授权后的STS结果与控制台资源所属账号比较，不能把主账号AccountId相同当作具体身份或会话策略相同。
- 远程VPC接口此前返回AuthFailure.TokenFailure / invalid token；这与已验证的CAM权限不足不同。工具曾提示自动刷新，但credential_refreshed=false。没有可用的远程auth工具或该远程会话的凭据过期时间字段，不能认定已成功刷新，也不能只凭STS成功认定VPC调用签名及地域正确。
- 本地插件auth(status)为REQUIRED、没有绑定环境；已按用户指示发起domestic/ap-shanghai账号级设备登录。目前最近读回为PENDING，须用户在浏览器完成授权。没有登出或重置远程插件，没有索要或读取明文密钥。
- 本地与远程为两个连接。完成本地授权不会证明远程凭据也已刷新；后续只在已登录的本地连接上查询STS、VPC及子网，使用同一条已验证身份链部署。

## 上一次实际提交的MCP创建参数（可证实）

工具mcp__cloudbase_remote__manageFunctions，action=createFunction，confirm=true。调用参数没有region字段（该工具schema不提供此字段），没有手工设置Namespace或CAM执行角色。

```json
{
  "action": "createFunction",
  "confirm": true,
  "code": {
    "cosBucketName": "7370-sports-project-dev-d0c0vbf2ec085",
    "cosBucketRegion": "ap-shanghai",
    "cosObjectName": "fnzip-upload/1795762359-1ff5e6ed0408a5e8/code.zip"
  },
  "func": {
    "name": "sports-private-net-probe",
    "type": "Event",
    "runtime": "Nodejs20.19",
    "handler": "index.main",
    "timeout": 30,
    "vpc": { "vpcId": "vpc-i67z5gxv", "subnetId": "subnet-67t75gsb" },
    "envVariables": {
      "NODE_ENV": "production",
      "PG_TENANT_TYPE": "DEDICATED",
      "PGSSLMODE": "verify-full",
      "PG_POOL_MAX": "2",
      "PG_ALLOW_LOCALHOST": "false"
    },
    "triggers": []
  }
}
```

结果：ResourceNotFound.Vpc，原文“未找到指定的Vpc，请创建后再试。”；内层SCF RequestId=c1c28802-ab9b-4cd6-b780-d7b1714efe8d，外层CloudBase RequestId=50db4408-55b0-4640-8bf2-18551917c3fb。

**证据边界**：这是MCP实参，不是捕获到的腾讯云HTTP请求。远程插件未暴露底层endpoint、X-TC-Region、EnvId→Namespace转换、实际执行角色或最终VpcConfig，不能把推定转换写成实测。需腾讯云通过双RequestId核对调用链；尤其确认内层SCF请求的账号/地域/Namespace和VpcConfig大小写及值。

## VPC只读请求记录

以下调用均明确顶层region=ap-shanghai、service=vpc、version=2017-03-12。

| Action | 实际params | 结果 | RequestId |
| --- | --- | --- | --- |
| DescribeSubnets | {"SubnetIds":["subnet-67t75gsb"]} | AuthFailure.TokenFailure / invalid token | 59feffe4-5844-4eaa-a3cc-a12170b02566 |
| DescribeVpcs | {"VpcIds":["vpc-i67z5gxv"]} | AuthFailure.TokenFailure / invalid token | e8b9237c-6ca3-4ccd-b491-72e8e4fb5ddb |

这些是此前真实调用，不是本轮新授权后重试结果。本轮未在PENDING凭据下重试它们，也未重新创建函数。

## CloudBase与独立SCF接口差异（官方契约）

| 项目 | CloudBase CreateFunction | SCF CreateFunction |
| --- | --- | --- |
| Endpoint | tcb.tencentcloudapi.com | scf.tencentcloudapi.com |
| Version | 2018-06-08 | 2018-04-16 |
| 资源定位 | 必填EnvId；请求不直接指定Namespace | Region必填；Namespace需显式核对，不能沿用default |
| Region | 官方写明不需要传递，由环境定位；不等于已经证明插件内层SCF地域正确 | 顶层请求头X-TC-Region=ap-shanghai，不能仅将Region塞进JSON params |
| 网络字段 | VpcConfig.VpcId / SubnetId | VpcConfig.VpcId / SubnetId |
| 权限边界 | tcb:CreateFunction等环境操作权限，以及平台委托链 | scf:CreateFunction等SCF权限、Namespace与VPC关联访问要求；TCB权限不自动证明SCF权限 |
| 错误信息 | 公开输出SCFErrorCode / SCFErrorMsg，可包含内层SCF错误 | 返回SCF自身错误和RequestId |

MCP的func.vpc.vpcId/subnetId是工具字段，云API字段应为VpcConfig.VpcId/SubnetId（首字母大写）。当前只能证明MCP参数符合工具schema，尚不能证明内部映射无误。

不能为绕过问题改为独立SCF default命名空间或换执行角色。若需切换调用路径，应保持同环境Namespace、地域、已批准VPC，并先完成只读核验。

官方来源：[TCB创建函数](https://cloud.tencent.com/document/api/876/137951)、[TCB网络字段](https://cloud.tencent.com/document/api/876/34822)、[SCF创建函数](https://cloud.tencent.com/document/api/583/18586)、[TCB CAM权限](https://cloud.tencent.com/document/product/598/98174)、[SCF CAM权限](https://cloud.tencent.com/document/product/598/70005)。

## 后续顺序和需要技术支持核对的问题

1. 用户完成本地账号级授权；读取新STS身份，确认所属账号及站点/地域与资源一致。绑定目标环境只改变本地连接上下文，不修改云资源。
2. 同一连接执行DescribeVpcs、DescribeSubnets，只读核验VPC/子网归属及地域、网段、可用区。成功后读取脱敏凭据状态；不输出明文临时密钥。
3. 在以上两项通过后，重试已授权临时诊断函数。无新VPC、无数据库网络改动、无TLS降级。
4. 若仍ResourceNotFound.Vpc，停止重复创建，补充新请求参数、同一身份STS结果及内外层RequestId，交腾讯云核查：TCB转发时的地域/Namespace/账号、角色委托、VpcConfig映射、网络归属与可见范围。
5. 函数创建及连接测试成功之前，不开始数据库迁移准备或执行。遗留ZIP精确清理授权仍有效，等有可用的已登录本地存储通道后完成。
