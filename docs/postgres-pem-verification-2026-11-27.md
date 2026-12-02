# 下载PEM后的SSL验证结果

目标sports-project-dev-d0c0vbf2ec085，postgres-3wcf5w26，ap-shanghai；VPC vpc-i67z5qxy，子网subnet-67t75gsb，私网172.17.0.12:5432。用户已在控制台启用SSL并提供Tencent-SSL/TencentDB-PG-SSL-CA/ca.pem。本轮未修改数据库配置、重置密码、执行迁移或创建业务表。

## 控制面与本地CA

DescribeDBInstanceSSLConfig返回SSLEnabled=true、ConnectAddress=172.17.0.12、CertSource=cloud，并提供HTTPS CAUrl；RequestId=85b0dfac-2774-4b6a-886c-80a72ded4522。没有从连接端抓取不可信证书替代用户提供的CA。

ca.pem包含两张CA证书，无私钥。中间CA为TencentDB for PostgreSQL CA，签发者Tencent Root CA；根CA自签名，两者有效期均为2022-06-17至2042-06-12。本地使用X509Certificate校验CA属性、有效期、中间证书签名及根自签名，全部通过。

- 中间CA SHA-256：19:B8:45:F6:9A:6D:9A:69:69:8D:FA:FA:75:BB:BD:18:6F:B2:E3:AC:C7:96:FB:D4:2C:8F:D1:1E:C4:13:2F:D0
- 根CA SHA-256：70:E2:E9:FC:C3:06:7F:87:CB:B5:4B:B1:D9:AA:EC:25:47:F1:5F:F4:83:BE:A1:EC:8C:5C:67:40:1F:72:6F:01

Tencent-SSL/整个目录及.env.connection-check.local均经git check-ignore确认被忽略，git ls-files未发现证书目录已跟踪文件。没有把密码、Token或私钥写入仓库。

## pg.Pool本地配置

复用现有backend/config.ts，不改事务实现。创建被Git忽略的cloudfunctions/.env.connection-check.local：production、DEDICATED、verify-full、PG_POOL_MAX=2、PGSSLROOTCERT=../Tencent-SSL/TencentDB-PG-SSL-CA/ca.pem。该相对路径从cloudfunctions目录运行；真实部署的CA路径为certs/ca.pem，不能将Windows本机路径直接用于Linux云函数。

现有poolOptionsFromEnv读取此CA后ssl.rejectUnauthorized=true、max=2；本地仅用虚拟连接串检查配置，没有发起本机私网连接。DATABASE_URL仍为空，等待专用测试账号在本机安全填写；不能把未完成的账号登录/SELECT写成成功。不使用数据库所有者作为正式运行账号。

## 云端实际TLS验证

按已有诊断授权创建临时Event Function，Nodejs20.19、256MB、30秒，仅注入非秘密配置与CA相对路径。CA作为公开信任锚随临时包携带，无数据库登录密码。

- 创建RequestId=831e8172-18dc-407a-906a-3bf20fbfbd9c。
- 详情读回Active、VPC/子网匹配、PGSSLROOTCERT存在；公网出站DISABLE，未新增NAT/EIP/公开路由。
- 调用RequestId=874bb27d-ca49-48d4-b564-4a5641f18967；实际Node v20.19.3。
- 通过PG SSLRequest后使用Node TLS连接，rejectUnauthorized=true，未覆盖checkServerIdentity，并额外执行tls.checkServerIdentity('172.17.0.12',cert)。

```json
{
  "success": true,
  "tcpConnected": true,
  "sslSupported": true,
  "tlsAuthorized": true,
  "addressMatched": true,
  "protocol": "TLSv1.3",
  "subjectAltName": "IP Address:172.17.0.12",
  "certificateValidFrom": "Nov 27 08:15:42 2026 GMT",
  "certificateValidTo": "Jun 12 04:08:36 2042 GMT",
  "fingerprint256": "C2:5D:E1:5D:21:7E:BD:18:1E:5B:C4:B0:A8:41:F9:FF:13:B0:E9:D4:A0:6A:60:E5:BA:E4:5A:24:6A:C5:52:26",
  "durationMs": 392
}
```

TLS链与IP SAN校验已实测通过，不需要PG_TLS_SERVERNAME覆盖。这里是无凭据TLS验证，不是pg.Pool登录或pg_stat_ssl会话验证：SELECT明确skipped，DATABASE_CREDENTIALS_NOT_CONFIGURED。本轮诊断函数整体success=false正是因为SELECT未执行且附带Auth检查在公网出站关闭时失败；TLS子项确实成功。此前已授权的公网出站测试中Auth401链路通过记录继续有效，本轮不为无关检查重开公网出站。

## 下一步与清理

另通过控制面固定只读SELECT读取实例实际参数：ssl=on、ssl_min_protocol_version=TLSv1.2、max_connections=2048。这是控制面元数据查询，不是尚未配置的专用账号pg.Pool登录，也不包含迁移或业务数据访问。

等待用户安全填写专用测试账号连接串，随后从私网位置用现有pg.Pool和固定只读SELECT验证实际身份及SSL会话；完整连接验证通过前不执行0001–0005迁移。

本轮临时函数已删除，RequestId=a924a015-c38b-458d-a6cf-cf12bb630598；删除后再读取函数列表确认。旧ZIP对象的宿主确认超时记录不等于本轮证书验证失败，不扩大范围删除其他对象。
