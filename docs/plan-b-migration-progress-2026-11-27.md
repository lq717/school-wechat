# 首次迁移阶段进度

> 更新：用户补充授权后迁移已成功，凭据已清除；临时函数删除被插件确认超时阻止。当前结果见 [迁移验收](postgres-migration-result-2026-11-27.md)。下文保留执行前阻断记录。

2026-11-27。用户已要求按既定顺序推进；本轮已完成迁移包准备和一次性函数创建。实际 SQL 迁移尚未执行，凭据注入被自动审批阻止，需要明确补充授权。

## 已完成

- CloudBase 本地插件账号级登录 READY，环境 sports-project-dev-d0c0vbf2ec085 / ap-shanghai。
- 执行前与阻断后均只读查询确认 fitness schema 不存在，三个业务角色状态符合预期。
- DescribeDBBackups 返回 1 份备份，Status=2，Id=3978256，返回的开始/结束时间为 2026-11-27 11:05:20 / 11:05:28，RequestId=6a32f7e1-181f-499c-b216-6bf2c315d9e9。仅查列表，未下载备份或进行恢复演练。
- 生成固定包 cloudfunctions/dist/sports-db-migrate-once：只含固定入口、既有 migration-runner.cjs、0001–0005、审核校验和、连接配置模块、腾讯云公开 CA 与锁定的 pg 依赖。不包含 env 文件或密码。
- 本地编译通过；迁移与连接配置相关测试 5/5 通过。入口在未启用时拒绝执行；本地修改打包 SQL 后能在连接前拒绝，测试后已恢复原 SQL。
- 创建 sports-db-migrate-once，Event、Nodejs20.19、256 MB、超时 180 秒，VPC=vpc-i67z5qxy、子网=subnet-67t75gsb。创建 RequestId=ccab45f3-702a-4375-94d5-fac6c3f395cb。
- 读回 Active，无触发器、无 HTTP 访问主机、普通公网出站关闭；该迁移只需私网 PG，不访问 Auth。
- 未配置凭据的实际云端调用返回 MIGRATION_NOT_ENABLED，未尝试数据库连接；FunctionRequestId=c5edbc17-fa0a-4b1e-b825-24499941c950，Duration=5ms，计费时长100ms。
- 阻断后再次读回环境变量数量0、触发器数量0，RequestId=a7aad935-d0d4-45e3-a8f2-ff44cc59dabb。

## 自动审批阻断

自动审批拒绝执行 `node scripts/configure-migration-secret.cjs --apply`，理由是将两个数据库账号的明文密码传送并保存到云函数环境变量属于敏感凭据向云端发送，需要用户明确授权发送到这个临时函数。该命令未执行；没有换工具或改调用路径规避。

待用户明确确认的内容：允许本机进程解密已经创建的 sports_migrator、sports_app 密码，通过腾讯云官方 SDK 的 HTTPS 接口，将 DATABASE_URL 与 APP_DATABASE_URL 注入且仅注入 sports-db-migrate-once 的服务端环境变量，用于固定迁移及权限验证。环境配置对有相应配置读取权限的云端管理员可见，因此不是端到端仅函数可解密的密文秘密存储。不得使用 sports_superadmin，密码不进代码、日志、聊天或前端。

获得确认后：先验证两个账号实际 TLS 登录和角色，再由 sports_migrator 运行原有迁移执行器，保持会话 advisory lock、逐版本事务、校验和与失败回滚；sports_app 仅作读取/有效权限和拒绝访问验证，池 max=2。迁移专用池 max=1。完成后先清除临时函数的两个连接串，再删除函数并确认清理结果。移除环境变量不代表平台历史审计/备份记录自动抹除，不承诺平台记录即时销毁。

当前临时函数保留等待明确授权，没有秘密、没有触发器，迁移启用标记缺失，调用会立即拒绝。本轮没有部署业务函数、网关或前端，没有修改数据库公网、TLS 或 VPC，没有执行业务 SQL。后续正式部署仍需分阶段确认。
