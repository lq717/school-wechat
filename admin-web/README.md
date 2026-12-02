# 校园体测电脑管理后台

Vue 3 + TypeScript + TDesign Vue Next，独立于微信小程序运行。功能范围、Service 边界和 Mock 限制见 [管理端前端说明](../docs/admin-frontend.md)。

```powershell
npm ci
npm run dev
```

默认地址 `http://127.0.0.1:5173`。`npm run build` 检查并构建，`npm test` 运行浏览器验收（需要 Playwright Chromium）。当前不接后端和登录鉴权。

多页签、缓存、未提交内容保护与外观配置见 [电脑后台工作区](../docs/web-workspace.md)。
