# PostgreSQL SSL只读核查与待确认操作

> 后续用户已自行开启SSL并下载CA。控制面读回SSLEnabled=true，指定PEM在VPC内的TLSv1.3信任链和172.17.0.12地址校验均通过。最新结果见[PEM验证记录](postgres-pem-verification-2026-11-27.md)；下文保留启用前核查，不代表当前仍未开启SSL。

环境sports-project-dev-d0c0vbf2ec085，上海；实例postgres-3wcf5w26。本轮仅控制面只读检查及官方资料核验，没有启用SSL、修改强制SSL、重置密码、部署诊断函数或执行迁移。

## 实测状态

- queryFunctions列表0个，已确认用户删除了临时诊断函数；RequestId=73d2aaa6-404b-4228-8acb-cfcfc090e7ab。
- postgres/DescribeDBInstanceAttribute：running、PG17.11、primary、PHYSICAL_LOCAL_SSD；VPC vpc-i67z5qxy、子网subnet-67t75gsb；目标私网172.17.0.12:5432 opened；RequestId=0877e601-5306-4948-b187-f63a5541d2e6。公网记录IP为空、Port0，不是已开通的公网连接地址；本轮未操作公网配置。
- postgres/DescribeDBInstanceSSLConfig（2017-03-12，顶层region=ap-shanghai，DBInstanceId=postgres-3wcf5w26）成功，RequestId=651a52a2-c4c2-47e9-81cb-e4b68b8ba3a8：SSLEnabled=false，CertSource=cloud；ConnectAddress、CertificateId/Domain/Issuer/Subject/BeginTime/EndTime/Status等为空，CertificateRemainDays=0；没有返回CAUrl或CACert。
- 这明确是当前SSL服务未开启，与此前私网PG SSLRequest收到不支持响应一致；不能再将问题仅描述为客户端缺CA，也不能把它视为实例永久不支持SSL。

## 能力判断及证据边界

官方TencentDB PostgreSQL提供DescribeDBInstanceSSLConfig、ModifyDBInstanceSSLConfig两个公开接口；SSL文档的版本前提为PG11及以上，当前17.11满足。该CloudBase实例能够被postgres产品SSL只读接口正常识别。可以据此准备平台云端证书的SSL启用方案，无需更换数据库或购买商业域名证书。

但只读查询不会替用户提交启用任务，无法证明该账号有修改SSL权限或CloudBase实例在写接口上没有额外限制。公开修改接口没有文档化DryRun字段，禁止用真实开启请求试探权限。审批后若被InstanceAccessDenied/StatusLimit等拒绝，保留RequestId停止，不升级策略、替换实例或绕过TLS。控制台如果明确提示CloudBase托管实例不允许此项操作，按该实例限制联系腾讯云核实。

## 控制台与API路径

优先从CloudBase数据库详情“跳转实例”进入当前同一实例，在TencentDB PostgreSQL实例管理的“数据安全→SSL”启用SSL；以实际控制台入口为准。保护连接地址选172.17.0.12，不能选择内部备用地址10.1.218.140、PostgREST端口或新增公网地址。

公开API等价方案（**未执行，需另行确认**）：

```json
{
  "service": "postgres",
  "action": "ModifyDBInstanceSSLConfig",
  "version": "2017-03-12",
  "region": "ap-shanghai",
  "params": {
    "DBInstanceId": "postgres-3wcf5w26",
    "SSLEnabled": true,
    "ConnectAddress": "172.17.0.12",
    "CertSource": "cloud"
  }
}
```

CertSource=cloud表示平台自签发云端证书，custom表示用户在腾讯云SSL产品托管的证书；custom需要CertificateId。这里选择cloud，不创建/购买其他SSL证书，不读取私钥。CertSource来自最新官方SDK请求模型；较旧公开页面仅展示前三个业务参数。API成功返回TaskId也不等于TLS已可用，需等待任务和实例状态收敛后复查。

## 如何获取及验证证书

1. SSL开启后，在同一实例SSL页下载官方CA包。官方文档列出TencentDB-PG-SSL-CA.zip，含PEM、JKS、P7B；Node.js使用PEM。获取的是公开CA链，不需要服务器私钥，也不需要Java keystore口令。
2. 重新调用DescribeDBInstanceSSLConfig，核对SSLEnabled=true、ConnectAddress=172.17.0.12，以及实际证书/来源信息。公开返回模型包含CAUrl，云盘版还可有CACert；本实例是本地SSD，不能预期一定有CACert。当前关闭态实际返回的是新版证书元信息字段，没有下载地址，不得据空字段编造CA或下载URL。
3. 若API返回CAUrl，使用官方可信下载通道；如仅给出HTTP下载地址，改用可信控制台/HTTPS或已认证API提供的CA内容取得，不将未经验证的证书作为信任根。若已开启仍无任何CA获取路径，停止并携带RequestId联系平台，不设rejectUnauthorized=false。
4. 记录CA的SHA-256指纹、有效期与BasicConstraints；连接时检查服务器证书的SAN/有效期是否覆盖172.17.0.12。CA包本身不是服务器叶证书，不能用CA的SAN代替叶证书主机名验证。
5. 现有pg.Pool配置保持PGSSLMODE=verify-full、ssl.rejectUnauthorized=true、PGSSLROOTCERT指向PEM。优先按IP SAN校验；仅在平台实际返回可信DNS证书身份并核明对应关系时才配置PG_TLS_SERVERNAME，不随意填写主机名或禁用checkServerIdentity。连接池max=2、业务事务不变。
6. 下一轮再单独安排已授权诊断函数复测TLS；有专用测试账号后才执行固定SELECT。此处准备SSL修改方案不代表已批准创建账号或数据库迁移。

## 强制SSL与中断影响

“启用SSL服务”与“强制所有传入连接使用SSL”是不同目标。ModifyDBInstanceSSLConfig的SSLEnabled用于开启SSL；不要将CloudBase页“强制SSL”开关当作无影响的证书下载按钮。本轮不修改强制策略，也不调整pg_hba或系统参数。

先让172.17.0.12上的应用客户端在verify-full下通过；之后如需全实例强制SSL，须核对CloudBase Auth、存储等托管组件及其他内部地址客户端的兼容性，并另行确认。客户端始终强制校验TLS，不因服务器同时接受其他连接而降低安全要求。

官方文档明确：开启SSL为加载证书会重启实例，需准备连接重建。即使没有业务表，CloudBase Auth等也可能受数据库短暂重启影响；必须选择可接受的维护窗口。没有新增规格或网络资源采购计划，具体平台任务影响以控制台提示为准，不承诺零中断。

## 下一步最小确认范围

仅在用户明确确认后：为该实例开启SSL、保护现有私网172.17.0.12、选择平台云端证书、接受可能的实例重启；随后只读回查并下载/检验证书。保持数据库公网关闭，不改VPC/子网、账号密码、业务对象或强制SSL策略。诊断部署与SELECT按既有授权边界执行，迁移仍需验证通过后另外确认。

## 官方来源

- [SSL设置及重启/证书下载说明](https://intl.cloud.tencent.com/pt/document/product/409/67850)
- [查询实例SSL配置与CA返回字段](https://cloud.tencent.com/document/api/409/116172)
- [修改实例SSL配置](https://intl.cloud.tencent.com/jp/document/product/409/78802)
- [最新官方SDK：CertSource与CertificateId定义](https://raw.githubusercontent.com/TencentCloud/tencentcloud-sdk-nodejs/master/src/services/postgres/v20170312/postgres_models.ts)
