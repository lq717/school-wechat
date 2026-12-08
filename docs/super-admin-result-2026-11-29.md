# lsnu_admin 唯一超级管理员设置结果

用户明确授权：把自己的账号单独设置为应用超管，并处理开发者微信关联冲突。2026-11-29 已完成并验证。

## 最终状态

- 账号：lsnu_admin；沿用原密码，未重置密码或创建重复账号。
- 应用角色：super_administrator，并保留 administrator 业务权限，以兼容既有五个函数；数据库读取确认超管总数为 1。
- 普通管理员不能停用、重置密码或重新关联超管；普通预录接口不能授予超管。数据库唯一索引阻止创建第二个超管。
- 开发者微信在当前 AppID 下的唯一关联已从 lsnu_demo01 转到 lsnu_admin。前者仍为正常学生测试账号，学生、预约、成绩均保留，未获得管理权限。
- 角色授予和微信转移在一个原子 DO 事务中执行，固定校验账号主键、UID、原角色和绑定数量，并写三条审计。操作 SQL 可安全重放，不重复授予或增加重复审计。
- 这不是数据库超管授权。运行数据库账号仍为 sports_app，pg.Pool max=2、verify-full、rejectUnauthorized=true、原 VPC 与日志配置均保留。

## 代码与迁移

- shared/auth.ts：增加 super_administrator 角色类型；普通预录类型明确排除此角色。
- cloudfunctions/backend/auth.ts：新增受保护超管目标检查，停用、改密、UID 关联均由后端检查。
- admin-web/src/views/Accounts.vue：独立显示“超级管理员”，保留普通角色入口。
- database/migrations/0006_super_administrator.sql：扩展角色 CHECK，新增唯一超管索引，不修改旧迁移。
- database/operations/set-lsnu-super-admin.sql：固定目标的角色与微信关联变更脚本，无密码或 OpenID 原文。
- 项目迁移 checksum：4f2973d8594d943fb712a2663c0fe78f6b812db6012436cc4f92b5b1972a64c8，已与云端 fitness.schema_migrations 对齐。
- 平台迁移版本：20261129170006；TaskId：task-f564255c44984bfc；状态 Succeed。

只更新 auth 函数，最终更新 RequestId 为 ddec735f-6fb2-4699-ab56-40ec5413ae63，状态 Active。其余四个函数未重新部署。管理端先发布 assets/index-4fz0SHfV.js，再发布首页；保留原文件。回退代码与原首页位于忽略目录 `.local-tools/super-admin-release-20261129/`，配置为 DPAPI 密文。

插件第一次数据库确认框超时，未执行；用户确认能看到弹窗后，通过插件确认并完成迁移，未绕过确认机制。auth 首次更新包漏带公开 CA，实际登录被安全校验拒绝；补回与原包相同的公开 CA 后完成修正并实际登录通过，没有关闭证书校验。

## 验证结果

后端 60 项测试全部通过，包括超管唯一、普通管理员不能修改超管、超管原有业务权限及既有事务/幂等回归。小程序类型与页面回归通过；管理端生产构建通过。

实际云端验证见 super-admin-result-2026-11-29.json：

1. 当前开发者微信在原生小程序教师登录页面使用真实账号密码成功登录，进入现场工作台；直接调用 getSession 确认两个角色，不注入伪造会话。
2. 线上 Web 使用真实账号密码登录，账号管理中 lsnu_admin 显示“超级管理员”。
3. auth 更新前后环境变量、运行时、内存、超时、VPC、公网出口、CAM 执行角色和日志配置逐项无差异。

数据库只读回查确认：超管 1 个，授权审计 1 条；lsnu_admin 微信绑定 1 条，lsnu_demo01 绑定 0 条。日志、聊天和仓库均未输出密码、Token、OpenID 或预约凭证。

今后使用此开发者微信应登录教师端 lsnu_admin。不得再直接运行旧的学生原生联调脚本并把该微信绑定回测试学生；需要学生原生测试时使用另一微信或单独批准关联变更。
