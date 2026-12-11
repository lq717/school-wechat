# 自动检查与测试

`.github/workflows/ci.yml` 在任意分支推送、面向 `develop` / `main` 的 PR，以及手动触发时执行。仅在本地写好文件不会启动 Actions，必须把工作流、辅助脚本及测试文件一起提交推送。

| 检查 | 自动执行内容 |
| --- | --- |
| Backend tests and static checks | 云函数类型检查，所有 `cloudfunctions/tests/*.test.cjs` |
| Mini program checks and frontend regression | 准备 npm 组件、类型检查、`tests/frontend.cjs` 聚合回归，以及未被聚合入口调用的根目录独立 `.cjs` 测试 |
| Admin web checks and build | Vue 类型检查、生产构建、所有 `admin-web/browser-tests/*.spec.ts`，自动启动本地 SQL 后端和 Vite |
| OpenAPI validation and SQL integration | OpenAPI 文档结构自检、`testing/linkage-extra.mjs` 真实后端与 PGlite 链路 |
| Patch hygiene | 本次提交或 PR 变更行的空白错误检查 |

浏览器失败时在 Actions 的 Artifacts 下载 `admin-web-test-results`，其中保留失败 trace；可在安装了 Playwright 的管理端目录用 `npx playwright show-trace <trace.zip>` 打开。测试超时也视为失败，旧的同分支 CI 会自动取消。

另有 `dependency-audit.yml`：每周一 UTC 02:00、手动触发或 PR 修改锁文件时，检查三个 npm 工程的锁定依赖；高危及以上漏洞会失败，报告保存 7 天。建议将其作为安全检查，避免作为无条件必需检查，因为它不会在每个 PR 上执行。

## 新增测试

- 后端使用 `cloudfunctions/tests/*.test.cjs`，由 Node 测试运行器自动发现。
- 管理端使用 `admin-web/browser-tests/*.spec.ts`，由 Playwright 自动发现。
- 小程序可沿用 `tests/frontend.cjs` 的聚合入口；根目录独立测试也由补充运行器自动发现。独立文件须能直接用 Node 运行，失败时必须返回非零退出码。
- `tests/fixtures/` 是夹具和辅助脚本目录，不会被一键执行，避免误运行数据写入或真实云联调脚本。

## 边界

CI 不需要生产密钥，不部署云函数，也不连接学校数据库。微信原生编译、扫码、定位及真机体验仍需人工验收。

`testing/` 的旧 mock/界面套件尚未全部纳入：部分绑定 Windows 绝对路径、仓库外分析数据或需修改应用云调用。当前只接入可独立运行的 SQL 链路和规范结构自检；后者不能证明文档动作表与最新源码完全一致。迁移这些旧套件时应独立修复其可移植性，不给 CI 配置真实账号或外部学生数据。

`develop` 和 `main` 的分支保护可在首次 Actions 成功后，选择上表五项为必需检查。配置 CI 不会自动修改 GitHub 的分支规则。
