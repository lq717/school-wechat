# 电脑后台工作区

2026-11-24。仅前端；继续使用 Vue 3、TypeScript、Vite、TDesign Vue Next，无新增运行依赖。

## 功能与交互

- 侧栏打开业务页签，每个业务页只开一个；工作概览固定保留。
- TDesign Tabs 支持切换和单页关闭，页签操作菜单提供刷新当前、关闭其他、关闭全部。
- KeepAlive 只缓存已打开的业务页面。切换保留筛选、分页、导入文件和批次输入；关闭或刷新销毁对应实例。再次激活数据页经 Service 刷新数据，保留查询条件，避免其他页修改后看到旧数据。
- 成绩导入的未提交状态由按页签索引的注册表统一保护。关闭、刷新和退出时检查受影响页面，包括后台缓存页面；浏览器刷新、关闭采用原生提示。普通页签切换和浏览器前后导航不会丢弃输入。
- 浅色、深色、跟随系统；校园蓝、运动绿、紫色；侧栏折叠、内容宽度和页脚开关；支持重置外观。
- 顶栏提供面包屑、刷新、主题、设置和浏览器全屏。

## 职责与持久化

`src/workspace/pages.ts` 是6个页面的唯一目录，组件名称与 KeepAlive include 配对。`composables/work-tabs.ts` 管理页签和缓存名单，`appearance.ts` 管理主题及浏览器偏好，`layout/` 使用 TDesign 组合外壳控件。业务仍经原有 Service 调用。

sessionStorage 仅保存入口标记和已打开的页面 ID；localStorage 仅保存外观设置。页面输入、文件和筛选仅存内存，刷新浏览器后不恢复；入口标记不是鉴权。退出清除页签及缓存，保留外观偏好。业务 Mock 自身的数据存储行为不变。

使用 TDesign 原生 `theme-mode` 与语义色变量覆盖页面、表格、抽屉、弹窗及登录页；禁止使用整体反色模拟深色主题。增加页面须在目录注册稳定组件名；不要增加各页面的独立 hash 监听。缓存页面的临时抽屉和弹窗在停用时关闭。

## 参考来源

参考 [FastapiAdmin](https://github.com/fastapiadmin/FastapiAdmin) 的多页签、KeepAlive 与外观设置交互；检查版本 `92a6f03d3bb569b70d0c94a8bc8b949804beaa13`，主要位置为 `frontend/web/src/layouts/fa-page-content/`、`layouts/fa-work-tab/`、`store/modules/worktab.store.ts`、`hooks/core/useTheme.ts`。

原项目采用 MIT 许可，版权所有 fastapiadmin。此处依据交互思路独立实现，未引入其 Element Plus、Pinia、路由框架或后端代码；仍采用本项目 TDesign 组件与 Service 约定。

## 验证

运行 `npm run build` 和 `npm test`（在 admin-web 目录）。浏览器回归覆盖缓存导入、隐藏草稿保护、外观持久化、跟随系统、页签去重与批量关闭，以及原有业务流程。

## 字体与文字层级

页面和 TDesign 的 `--td-font-family`、`--td-font-family-medium` 统一使用系统无衬线字体栈，中文依次回退到苹方、微软雅黑 UI、微软雅黑，末尾保留 Arial / sans-serif。不加载远程字体。正文 14px / 400，表格名称等强调文字 500，页面标题 22px / 500；统计数字和品牌标识保留更高字重。浅色主文字采用深灰，深色沿用组件库语义色。避免给表格的所有关键字段统一使用 600，在 Windows 微软雅黑上会直接呈现粗体。
