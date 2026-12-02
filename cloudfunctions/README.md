# 云函数后端

当前已实现五个 CloudBase 云函数入口及 PostgreSQL 业务逻辑，使用 Node.js + TypeScript。前端默认使用真实云调用，Mock 仅保留测试夹具。

2026-11-26：认证改用 CloudBase Auth 官方接口，预录账号及迁移以 [平台融合说明](../docs/cloudbase-auth-migration.md) 为准。

请先阅读 [后端接入与部署说明](../docs/backend-deployment.md)，其中包含数据模型、账号预录、微信关联、迁移、初始化、环境配置和验证边界。

在本目录执行：

```powershell
npm ci
npm run check
npm test
npm run build
```

产物位于 dist/auth、dist/appointment、dist/checkin、dist/fitness、dist/admin，每个函数入口为 index.main；部署前在各产物目录执行 npm ci --omit=dev --ignore-scripts。

本次未建立或部署真实云环境。没有配置时明确返回 BACKEND_NOT_CONFIGURED，不启动测试存储或生成虚构数据。
