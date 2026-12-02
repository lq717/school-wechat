# CloudBase Auth 融合与迁移

> 后续新增账号查询与启停接口、0004 迁移等见 [上云前后端补齐契约](backend-completion.md)。

更新：2026-11-26。当前认证接入以本文为准。保留学校预录账号密码；CloudBase Auth 验证密码并签发、刷新、撤销令牌，PostgreSQL 保存学生名单、平台 UID 关联和业务角色。没有部署或调用真实云环境，没有启用邮箱、短信、匿名登录或公开注册入口。

## 认证边界

| 由 CloudBase 提供 | 本项目负责 |
| --- | --- |
| 用户名密码认证及平台安全策略 | 学校名单、账号预录和身份核对 |
| access_token / refresh_token 及有效期 | 关联平台 UID 与原业务账号 ID |
| 刷新与退出接口 | Service 调用、平台令牌本地缓存、到期前刷新 |
| 平台用户创建及密码修改 API | 管理员授权、预录失败重试与审计 |
| 平台身份的真实性 | 查询本人数据、签到人员和管理员业务权限 |

旧的 password_credentials、account_sessions 不再被运行时代码读取或写入；本项目不再包含密码哈希验证及业务会话签发。历史表暂不删除，以便核对归档。预约凭证仍使用自己的随机码和加密逻辑，它不是登录令牌，不能与 CloudBase access token 混用。

## 固定接入方式

本次使用官方 CloudBase Auth HTTP v1 协议，而非混用不同 SDK 的登录方法：

- POST /auth/v1/signin：预录用户名密码登录。
- POST /auth/v1/token：以 grant_type=refresh_token 刷新，保存平台轮换后的令牌。
- GET /auth/v1/user/me：由平台核验 access token 并取得可信 sub（UID）。
- POST /auth/v1/user/signout：由平台退出，前端同时清除缓存。

选用支持普通用户名的 CloudBase Auth 登录模式，并在控制台开启用户名密码登录；不把仅支持邮箱/手机号的 GoTrue 默认密码接口当作用户名接口。无需为学生配置邮箱或手机号。

账号预录和密码修改使用腾讯云官方 TCB 专用 SDK 的 CreateUser / DescribeUserList / ModifyUser。用户名采用两套接口兼容的5—24位字母、数字、点、下划线、短横线，首位为字母或数字；学号可以是纯数字并保留前导零。预录密码10—32位，以字母或数字开头，至少包含大小写、数字、特殊符号中的三类；实际允许字符和安全策略仍由平台最终校验。

客户端只调用现有 auth 云函数，页面不直接读写数据库。auth 云函数转发平台认证协议，不另签发业务 Token。Web 用 Authorization: Bearer 发送平台 access token；原生小程序通过 wx.cloud.callFunction 的 accessToken 字段发送，后端同样向平台核验。业务角色一律从 PostgreSQL 查询，忽略用户自行填写的角色、UID 或学生 ID。

## 登录与刷新

1. 用户输入学校预录账号密码。
2. auth.login 调用平台登录；仅当平台 UID 已映射到启用的学校业务账号时才返回业务身份。
3. 业务返回值包含 uid、accessToken、refreshToken、expiresIn、expiresAt、student、roles；本地只缓存平台令牌及过期时间，不缓存密码。
4. 请求前30秒内即将到期时调用 auth.refresh；并发请求合并一次刷新，避免 refresh token 轮换冲突。
5. 刷新请求不带过期 access token。刷新失败且平台明确拒绝凭证时清理会话；平台网络故障保留缓存。
6. 不在写请求失败后自动重放写操作。预约仍沿用原 requestId 幂等规则。
7. 退出直接调用平台 signout，即使 access token 过期也不先用业务身份校验阻断退出。是否撤销其他设备、密码修改后哪些令牌立即失效，遵循平台策略，不由本地空会话表作保证。

小程序首次账号登录成功后，继续通过官方云函数上下文记录可信 OpenID 与学校账号的业务关联。当前不开放独立微信免密登录，也不根据客户端 OpenID 换取 Token。若将来启用平台微信登录，应使用平台绑定身份源接口关联到同一 UID，不能生成另一个身份后自动认领原学生。

## 数据库升级

构建后显式运行迁移脚本，按版本执行新增的 0003_cloudbase_auth.sql：

- accounts 新增 cloudbase_uid 文本字段，不将平台 UID 强转为 UUID。
- 同学校范围内平台 UID 唯一；原 accounts.id 及预约、审计、学生关联保持不变。
- 旧 provider=password 账号禁用，旧本地会话全部撤销。
- 旧密码和会话表仅保留历史，不作为平台认证失败时的回退路径。

旧账号不能靠用户名相同自动升级为某个平台账号。管理员核对平台 UID 后，通过 auth.linkAccount({accountId, uid}) 关联；平台用户名须与学校预录账号匹配。新账号通过 auth.provisionAccount 预录。新账号本地先保持禁用，远端创建成功后才启用；远端失败可用同一用户名和同一名单/角色重试，沿用同一 UID，且不会覆盖已经创建的平台密码。需要调整密码时单独调用 resetPassword。

CloudBase 与 PostgreSQL 的写入不构成一个分布式事务。本实现保留禁用的预录记录以便重试和核对，不在平台 API 未知成功状态下删除平台账号，也不返回虚构成功。

## 环境配置与首个管理员

cloudfunctions/.env.example 补充：

- TCB_ENV：目标 CloudBase 环境。
- CLOUDBASE_AUTH_BASE_URL：官方 Auth 基地址，留空由环境 ID 推导；若目标地域提供不同域名，应填写该环境官方地址。
- CLOUDBASE_AUTH_CLIENT_ID：应用 client_id，留空使用环境 ID。
- TCB_REGION：目标环境地域。
- 平台账号管理权限：优先使用云函数角色注入的 TENCENTCLOUD_SECRETID / TENCENTCLOUD_SECRETKEY / TENCENTCLOUD_SESSIONTOKEN；本地初始化可使用 TCB_MANAGER_SECRET_ID / TCB_MANAGER_SECRET_KEY / TCB_MANAGER_SESSION_TOKEN。仅预录、关联核对和重置需要这些服务端管理权限，客户端不得获得。
- 原 DATABASE_URL、SCHOOL_SCOPE、CREDENTIAL_KEY 保持；CREDENTIAL_KEY 只用于预约凭证，不用于登录签名。

推荐在 CloudBase 控制台创建首个管理员平台账号，再填写 BOOTSTRAP_USERNAME 和 BOOTSTRAP_CLOUDBASE_UID，运行 bootstrap 关联原业务主键和角色。也可填写 BOOTSTRAP_PASSWORD，由脚本调用官方平台 API 预录。两种方式都不把密码写入 PostgreSQL；脚本不会在已存在启用的平台管理员时再次创建首个管理员。完成后移除初始化凭据。

在 cloudfunctions 中执行：

```powershell
npm ci
npm run check
npm test
npm run build
node --env-file=.env scripts/migrate.cjs
node --env-file=.env scripts/bootstrap.cjs
```

先在测试数据库核对迁移，再决定正式环境操作。不要直接重跑初始建表，不需要改项目 AppID。迁移、初始化和真实云部署均未在本次执行。

HTTP 网关的 auth 路由需允许登录和刷新请求到达云函数；其中的管理动作仍由平台令牌和业务权限保护。其他函数可以启用网关平台鉴权，云函数仍会核验平台身份和学校角色。CORS 已允许 Authorization 请求头。不存在旧 sessionToken 兼容回退；前端和五个函数应配套更新，用户需重新登录。

## 检查与实际联调

本地 SQL 测试注入外部 AuthProvider 测试适配器，正式入口只创建官方平台适配器，没有本地账号认证模式。平台协议测试替代 fetch 以检查端点、Bearer、参数、返回值及错误脱敏；这证明接线与错误处理，不证明真实环境已完成认证。

真实环境还需核对：用户名登录开关、client_id、Auth 地址、平台用户管理 API 对该环境模式的支持、云函数 CAM 权限、平台密码和验证码策略、退出/密码修改的令牌撤销行为，以及微信可信上下文。若目标环境不支持对应预录 API，应在控制台预录后关联 UID，不能以邮箱占位账号或本地密码验证绕过。

官方依据：[账号密码登录](https://docs.cloudbase.net/http-api/auth/auth-sign-in)、[令牌刷新](https://docs.cloudbase.net/http-api/auth/auth-grant-token)、[当前用户校验](https://docs.cloudbase.net/http-api/auth/user-me)、[退出](https://docs.cloudbase.net/http-api/auth/auth-sign-out)、[平台用户管理](https://docs.cloudbase.net/api-reference/manager/node/user)、[认证模式差异](https://docs.cloudbase.net/en/api-reference/webv4/authentication)。

## 本次验证结果

- 后端38项自动化测试、严格类型检查及五个独立函数构建通过。
- 独立 appointment 部署包的生产依赖离线安装与 index.main 加载通过，不依赖测试身份服务。
- Web20项浏览器回归通过，包括平台令牌到期前刷新、刷新页面保持登录、退出以及名单与成绩业务。
- 小程序 TypeScript 4.1.2、43个页面/组件引用链、平台令牌传递与并发刷新、原页面回归通过；Web生产构建通过。
- 0003迁移在本地 PostgreSQL 引擎上验证了原业务主键、学生关联和历史哈希保留，旧账号禁用及旧会话撤销。
- 新增 SDK 间接依赖已锁定修复版本，依赖安装审计0项漏洞。没有引入邮箱、短信或公开注册流程。
- 测试使用外部身份服务测试适配器和协议请求替身，未执行真实 CloudBase 认证、用户创建、生产数据库迁移或部署。平台实际开关、CAM权限和身份源仍需在目标环境联调。
