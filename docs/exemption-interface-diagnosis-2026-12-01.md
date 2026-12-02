# 免测审核“未知管理操作”排查

日期：2026-12-01。仅只读检查云函数元数据、下载当前代码包并本地分析；未修改云环境、数据库、权限、网关或真实申请。

## 结论

前端与本地后端的免测调用契约一致。当前配置访问的 `sports-project-dev-d0c0vbf2ec085` 环境中，`admin` 云函数仍使用不包含免测逻辑的旧包。

| 检查项 | 结果 |
| --- | --- |
| 前端列表调用 | `admin / getExemptionPage`，参数为 `[query]` |
| 本地后端分发 | `backend/index.ts` 将三个审核动作交给 `exemptions.dispatch` |
| 本地权限 | 列表、详情和审核均经过 `administrator(actor)` |
| 云端函数状态 | Active，`$LATEST`，更新时间返回值为 `2026-11-29 20:34:03` |
| 下载包中的 backend/index.js | 不包含 `getExemptionPage`、`reviewExemption`；已有 `getSessionOptionPage` |
| 下载包中的 backend/exemptions.js | 不存在 |
| 旧版失败路径 | 动作进入旧 admin 分发 default，返回“未知管理操作” |
| 本地验证 | 后端编译通过，`tests/exemptions.test.cjs` 的 12 项内存 PostgreSQL 测试全部通过 |

这不是没有申请记录，也不是 CSS 或界面组件产生的错误。上一轮界面验证采用隔离响应，不代表线上接口已经可用。不要通过前端更名、隐藏错误或回退到虚构数据掩盖此问题。

## 待发布事项

1. 按 `docs/exempt-application.md` 核验真实环境是否已执行 `database/migrations/0008_exempt_application.sql`；本次未查询生产迁移表，因此不将迁移缺失作为已证实事实。
2. 发布包含本地免测分发及实现的云函数包。当前审核页面依赖 admin；完整学生申请、成绩查询和代入只读链路须核对相关函数，不能只发前端。
3. 发布后使用授权测试账号验证真实列表、材料链接和审批；审批会产生正式成绩及预约变更，不在只读排查中执行。

线上迁移和部署需用户明确要求；当前未执行上述写入操作。下载地址、凭据和云端环境变量未写入本报告。
