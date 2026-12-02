# 开发入口

修改本项目前先阅读 [原生小程序开发约定](docs/miniprogram-development-guide.md)，再查看本次涉及的源码和配置。文档中的未来目录和示例不是已经实现的功能。

当前页面、导航、已实现范围和待完善功能以 [前端框架与页面规划](docs/frontend-plan.md) 为准。

界面使用正式业务文案，不显示“演示”“页面预览”等开发说明。Mock 与接入限制记录在代码和开发文档中。预约页优先采用简洁的日期、时段列表布局和 TDesign 组件。

本项目的小程序保持微信原生 TypeScript、WXML、WXSS、JSON 结构，基础 UI 优先使用已安装的 `tdesign-miniprogram`。学生端沿用绿色风格，`miniprogram/admin/` 为蓝色手机现场工作台分包。启动先到身份选择页，再由 CloudBase Auth 验证学校预录账号密码；PostgreSQL 按平台 UID 关联学生名单和管理角色，首次小程序登录记录可信微信关联。不提供邮箱、短信或公开注册入口，不自行保存密码或签发会话。

`admin-web/` 是独立的电脑管理前端，使用 Vue 3、TypeScript、Vite、TDesign Vue Next，负责配置、表格和批量数据操作。不要把桌面后台塞进小程序或将其依赖加入根目录 npm。

前端组件优先使用 TDesign 或成熟组件库，已有组件能满足需求时不要自行重写；可借鉴本地 FastapiAdmin 的组件使用和交互设计。仅为现成组件无法覆盖的业务行为编写必要代码，优先核验现有库的 API 与组件注册。

总体汇总、单项统计、历年对比、学生及成绩明细列表均必须按页获取，默认每页20条，复用 TDesign 分页和现有请求状态处理。不得先加载全量明细再在前端切页；进入对应页签才请求，搜索或筛选改变回第一页。样例数据也使用分页契约，后续真实接口在 SQL 查询中完成筛选、计数及 LIMIT/OFFSET。

页面协调交互，业务数据统一经 Service 获取；三个端当前默认使用真实云函数调用，未配置时报错，不回退到 Mock。虚构数据只保留在 tests/fixtures，不得导入正式应用。管理端范围见 [管理端前端说明](docs/admin-frontend.md)，云函数、数据库迁移和账号初始化见 [后端接入说明](docs/backend-deployment.md)。后端采用 Node.js + TypeScript、PostgreSQL 和五个 CloudBase 云函数，不引入 Redis、消息队列或复杂 RBAC；未经明确要求不部署真实云环境。

## Windows 约束

当前环境是 Windows 11 家庭版 中文版（版本号：25H2）/ pwsh7。

- 默认禁止使用 Bash 语法，除非确定 shell 处在 Linux 环境。
- 不要使用 Bash 引号/转义习惯；在 PowerShell 命令里，复杂正则优先用单引号包裹。
- 如果正则本身同时包含单引号和双引号，优先拆成多个简单 `rg` 命令。
- 执行多行 Python 禁止使用 Bash heredoc；改用 PowerShell here-string 管道传给 `python -`。
- pwsh 中，`foreach`、`if` 等语句块不能直接作为管道输入；先使用 `$()` / `@()` 包裹，或先赋值给变量。普通命令输出可直接进入管道。
- PowerShell 使用 `rg` 时，通配目录必须先用 `Get-ChildItem -Filter` 展开为真实路径，禁止直接把含 `*` 的搜索路径传给 `rg`。
