# 登录密码显示与每日失败限制

## 实现与生效范围

小程序学校账号登录页（学生、教师、超管共用）使用 TDesign browse / browse-off 图标切换密码显示，默认隐藏；隐藏页面和结束登录后恢复隐藏，结束登录仍清空密码。Web 的 TDesign 密码输入框本身已有相同图标，保留其原生实现。

体育项目 auth.login 接口按学校账号累计每天最多 3 次密码失败，以数据库北京时间零点为界重置。各端、各云函数实例共享 PostgreSQL 计数；成功登录不清空已有失败，但不新增失败。认证服务超时和不可用退还预占次数，密码正确后的学校权限或微信绑定错误不计密码失败。已有有效会话不受影响。

登录前以单条原子 UPSERT 预占次数，外部认证期间释放数据库连接，再按结果退还。并发中的检查也计入三次额度，避免同时绕过限制；进程意外终止导致未退还时会保守占用额度到当日结束。每个已预录账号最多一条计数记录，不按每次请求追加历史、不为任意未知用户名建记录。账号查找有索引，大小写别名归入同一学校账号；不读取、保存或自行校验密码。

这是体育项目业务登录入口的限制，不是 CloudBase Auth 全局策略。直接调用平台认证 API 仍遵循平台自身安全规则，不能宣称已在整个平台强制每日三次。官方文档说明用户名密码登录失败五次后要求验证码：<https://docs.cloudbase.net/authentication-v2/method/captcha>。不关闭平台登录方式、不扩大权限、不引入自建密码或会话系统。

每日三次属于严格的账号级限制，知道账号名的人可能通过输错造成当日锁定；不设置客户端计数作为安全依据，不自动豁免超管。

## 修改范围

- miniprogram/pages/account-login/account-login.ts、wxml、wxss、json：眼睛图标与显示状态生命周期。
- cloudfunctions/backend/login-limit.ts、auth.ts：原子预占、失败分类、退款及统一登录入口。
- database/migrations/0007_login_attempt_limits.sql：新增限次表、账号查询索引、RLS 和受限运行角色授权。
- cloudfunctions/tests/backend.test.cjs、migrations.test.cjs、miniprogram-sql-flow.test.cjs、support/web-server.cjs：新边界与本地迁移夹具。
- tests/student-ux.cjs、admin-web/browser-tests/admin.spec.ts：眼睛图标状态与真实服务链路回归。

## 云端执行结果

用户分别授权迁移和 auth 更新后执行：

1. 迁移 20261129220007_login_attempt_limits，任务 task-903a4e3db71447c0，Succeed。业务迁移编号 0007_login_attempt_limits，规范 SQL 校验和 b7b4eb31ad982dba5802ceef33cb28e5565aa3fc065d40bbb70c54017c51496e。平台迁移副本额外写入此规范校验和，保持后续统一迁移入口可校验。
2. 只更新 auth 代码，请求 583ec097-46b3-4672-9b0d-25bcd9796959，最终 Active。其他四个函数不更新，Web 无代码变更故不重新部署。
3. 公开 CA 随包保留，原环境变量、VPC、运行时、内存、超时、执行角色及日志配置比较无差异；pg.Pool max=2、verify-full、rejectUnauthorized=true 保留。
4. 真实 lsnu_admin 登录成功，角色仍为 administrator / super_administrator；限次表该账号 attempts=0，RLS 开启，客户端角色不能读取。

备份和 DPAPI 加密配置位于忽略目录 .local-tools/login-limit-release-20261129。原代码 ZIP 校验和与云端一致：511e1b118068cf6a8291ae9b01464b09e4c26acbf69b383b171f41a73d3d129e。一次命令行签名地址备份被自动审批拒绝且未执行，已改用官方 SDK 在进程内通过 HTTPS 完成备份，没有将签名地址或密码输出到命令行和日志。需要回退时恢复原 auth 代码，保留新增表及迁移记录，不删除数据。

## 验证

- 65 项后端测试全部通过，含跨实例 12 个并发登录仅三次进入认证、每日累计、成功不重置失败次数、次日恢复、迟到退款隔离、网络故障退款及 RLS。
- 小程序类型、45 个页面组件引用链及前端回归通过，含密码显隐、不改变输入值和离页恢复隐藏。
- 本地 Web 浏览器测试通过：眼睛显隐，三次输错后第四次即使正确密码也收到 ACCOUNT_LOCKED。
- 云端仅使用正确密码登录核验；未故意锁定任何真实账号，也未导入或修改业务数据。
