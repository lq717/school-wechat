# 分析模块修复与交付

- 正式页面调用 fitness 的 getMyAnalysis/getMyAdvice，移除应用中的固定样例。
- 离线导入、方案和个人导出沿用 report_id/batch_id；同日多批次不覆盖。无法唯一关联的 Excel 记录禁止导入主系统。
- 应用迁移 0009_analysis_personal 后可导入报告分析。当前未实施真实云部署或数据库迁移。
- 接口校验登录学生、报告归属和批次已发布；报告版本变更后旧分析失效，历史点只返回已发布报告。
- 年级评分线按 g12/g34 分组；缺测、无分析、达标分别展示。
- 入口改用 TDesign Cell，项目与周切换用 Tabs，重点项用 Tag；保留业务卡片与 ECharts，沿用绿色、灰底白卡和 20rpx 圆角。

验证入口：

```powershell
python -m unittest discover -s analysis/tests -v
node --test tests/analysis-delivery.cjs
node cloudfunctions/scripts/compile.cjs --check
```

Node 检查需要已有 TypeScript，可用 TYPESCRIPT_PATH 指定。Python 回归仅用标准库，不需要连接真实数据源。接口测试含 PGlite 内存 PostgreSQL 的迁移及 SQL 执行。小程序类型检查使用现有 tsconfig；本分支原有 npm check 的后续 tests/frontend.cjs 未纳入 Git，不能将该总命令报告为通过。页面实际布局仍需开发者工具或真机验收。

最终验证：7 项 Python 回归、8 项 Node 回归（含全部数据库迁移及导入 SQL、小程序完整类型检查）和后端类型检查通过。与 develop 免测功能合并时保留双方路由及只读接口白名单；免测认定不生成训练建议，也不显示距离下一档。
