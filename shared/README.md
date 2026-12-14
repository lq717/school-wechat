# 共享契约

auth.ts 和 platform-auth.ts 定义 CloudBase Auth 令牌、学校 UID 关联及预录账号契约。外部调用为 action + args，Web 用 Authorization: Bearer 传平台 access token，小程序通过 accessToken 字段传递。接入说明见 docs/cloudbase-auth-migration.md。

`frontend.ts` 复用现有前端类型，不含运行时代码；`contracts.ts` 推导原 Service 方法契约，另定义当前预约写入事件；`booking.ts` 定义与现有数据库对应的后端实体；`errors.ts` 统一后端错误码和响应。

当前仅后端消费；小程序不从源码根目录外导入。现有前端模型和默认 Mock 不变。详细字段、事务规则及兼容差异见 `docs/backend-contracts.md`。
