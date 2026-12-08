# 原生微信小程序开发约定：学生体质健康测试查询

> 2026-12-01：显式本地开发模式已接入。桌面开发者工具默认访问本机 SQL 后端及 tests/fixtures 数据，体验/正式版保留云端；不是云端故障时的 Mock 回退。启动命令与本地账号见 [本地开发](local-development.md)。

> 2026-11-25 更新：业务 Service 已接正式云函数，账号页验证预录凭据，Mock 迁到 tests/fixtures。以下早期“仅前端/Mock/未鉴权”记录保留为历史；当前配置与运行见 [后端接入说明](backend-deployment.md)。原生分层和组件约定继续有效。

更新日期：2026-11-23。供后续开发者和编码代理在修改本项目前阅读。

本文初始项目检查记录来自 2026-11-21。2026-11-22 已按产品草案搭建学生端框架，当前页面及实际完成范围见 [前端框架与页面规划](frontend-plan.md)；下文的初始目录快照不代表最新页面列表。

## 1. 项目定位和当前事实

本项目使用微信开发者工具生成的原生 TypeScript 模板，页面由 TS、WXML、WXSS、JSON 四类文件组成。继续沿用现有结构，优先采用已安装的 `tdesign-miniprogram`。2026-11-23 用户扩展前端范围：学生端、手机现场工作台及独立电脑管理后台，均先接 Mock，不开发后端或数据库；详见 [管理端前端说明](admin-frontend.md)。本文原生约定适用于小程序部分，电脑后台的依赖和构建独立放在 `admin-web/`。

本次检查的实际文件：

| 文件或目录 | 当前情况 |
| --- | --- |
| `project.config.json` | `miniprogramRoot` 和 `srcMiniprogramRoot` 均为 `miniprogram/`；启用了 TypeScript 编译插件 |
| 根目录 `package.json` | 声明 `tdesign-miniprogram: ^1.18.0`；npm 脚本原本为空 |
| 根目录 `node_modules/tdesign-miniprogram/package.json` | 实际安装版本为 `1.18.0`；小程序发布目录为 `miniprogram_dist` |
| `tsconfig.json` | CommonJS、ES2020、strict、本地 `typings/`；后续代码保持这些约束 |
| `miniprogram/app.json` | 示例首页和日志页；使用 `glass-easel` 组件框架 |
| `miniprogram/pages/index/`、`logs/` | 模板页面均使用 `Component({...})`，并非只能用 `Page({...})` |
| `miniprogram/app.ts` | 保留模板登录和日志示例；还没有学生认证及数据查询逻辑 |

本文后续的目录、接口和页面规划属于**本项目的设计约定**，不是微信官方强制规定，也不表示对应功能已经实现。

## 2. 从 Web 分层理解小程序

适合本项目的方式是：**页面协调交互，组件负责展示，Service 提供业务数据，Mock 或真实数据适配负责数据来源。** 原生小程序提供界面、生命周期、通信和平台 API；业务分层由项目自己决定。

| 熟悉的 Web 概念 | 本项目的对应位置 | 职责 |
| --- | --- | --- |
| 页面视图、视图模型 | `pages/**` 下的 WXML、WXSS 和页面 TS | 展示、事件处理、导航、筛选状态、加载状态 |
| Controller 的部分协调职责 | 页面 TS | 收集输入、调用 Service、将结果转换成视图数据 |
| Service | `services/*.service.ts` | 提供稳定的业务方法，屏蔽具体数据来源及传输格式 |
| DTO/业务模型 | `models/*.ts` | 定义查询参数、成绩、状态及服务契约 |
| API client/数据源实现 | Service 内部的 Mock；后续需要时加入 HTTP/云调用实现 | 读取或请求数据，校验并映射外部响应 |
| 可复用 UI | TDesign 和 `components/**` | 基础交互组件和体测业务展示组件 |

页面不是服务端 HTTP Controller。前端也不需要先建立一套 Controller → Service → Repository → CRUD 的层级。当前系统以查询为主，服务方法直接用业务语言命名，例如 `getReports`、`getReportDetail`；没有编辑需求时不制造增删改接口。

默认依赖方向：

```text
WXML/WXSS ↔ 页面 TS → services/fitness.service.ts → Mock 实现
                   ↓                            → 后续 HTTP/云调用实现
             业务展示组件

页面、组件、Service → models
需要格式化的代码   → 纯 utils
数据源选择        → config
```

页面及展示组件不能直接导入 Mock 文件，也不能依赖 HTTP 状态码、云函数名称或后端原始字段。Service 不依赖页面，不调用 `setData`，不弹 Toast，不负责导航。

## 3. 目录按功能逐步增加

保留现有根目录和 `miniprogram/`，不引入新的框架、构建器、依赖注入或状态管理库。以下是后续业务开发时的推荐结构，不需要一次性创建所有空目录：

```text
wechat_pro/
├── docs/miniprogram-development-guide.md
├── package.json
├── package-lock.json
├── project.config.json
├── tsconfig.json
├── typings/                         # 平台声明，不放业务类型
└── miniprogram/
    ├── app.ts / app.json / app.wxss
    ├── pages/
    │   ├── index/                   # 当前模板；后续可按确认的方案调整
    │   ├── logs/                    # 当前模板
    │   ├── reports/                 # 未来：体测记录查询
    │   └── report-detail/           # 未来：单次体测详情
    ├── components/
    │   ├── report-summary/          # 未来：多处复用的业务摘要
    │   └── test-item/               # 未来：单项成绩及状态
    ├── models/fitness.ts            # 查询和成绩契约
    ├── services/
    │   ├── fitness.service.ts       # 页面使用的公开入口
    │   └── mock/fitness.mock.ts     # 内部 Mock 实现及固定样本
    ├── config/data-source.ts        # 后续有切换需求时增加
    ├── utils/                      # 已有；只放无副作用的通用函数
    └── miniprogram_npm/             # 微信工具构建产物，不手改
```

同一业务的页面文件保持同名：`reports.ts`、`reports.wxml`、`reports.wxss`、`reports.json`。页面专用格式化函数可先放在该页面目录，真正复用后再提取。Service 按体测、学生资料等业务拆分；不要建立一个包揽全部逻辑的 `common.service.ts` 或 `utils.ts`。

## 4. 页面、组件与状态更新

平台事实：`Page` 的 `onLoad` 接收路由参数，`onShow` 对应页面显示，`onReady` 对应初次渲染完成，`onHide` 对应隐藏，`onUnload` 对应卸载。官方声明同时允许生命周期回调返回 `Promise<void>`。[微信官方 Page 类型与说明](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.page.d.ts)

当前模板使用 `Component` 构造页面，后续优先保持这个写法。使用它定义页面时，页面事件和页面生命周期（如 `onLoad`、`onUnload`）写入 `methods`；组件自身的创建、挂载、销毁放入 `lifetimes`。不要把 `Page` 对象结构原样贴入 `Component`。[微信官方：使用 Component 构造器构造页面](https://developers.weixin.qq.com/miniprogram/dev/framework/custom-component/component.html)

本项目约定：

- 初始查询放在页面 `onLoad`，仅在需要“每次返回页面刷新”时使用 `onShow`。不要同时在挂载和显示时无条件重复请求。
- 普通业务展示组件用 `lifetimes.attached` 做自身初始化，`lifetimes.detached` 清理计时器或订阅。展示组件不自行查询学生成绩。
- `pageLifetimes.show/hide` 反映组件所在页面的显隐，和组件挂载、销毁有区别。
- 路由参数只传报告 ID 等轻量标识；在页面校验后传给 Service。不要通过 URL 搬运完整成绩对象。
- 请求序号、计时器、请求任务等非展示值放在实例字段中，避免模块级可变状态在多个页面实例之间串用。

平台事实：`setData` 用于更新视图数据；直接赋值 `this.data.xxx` 不能替代它。只传可 JSON 化的数据，不把 `undefined`、函数、Promise、Error 实例或请求任务放入视图数据。自定义组件使用 `properties` 接收输入，`triggerEvent` 向外发送事件。[微信官方 Component 类型与说明](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.component.d.ts)

本项目采用单向数据流：父页面传 `report`、`loading` 等属性，子组件发出 `retry`、`select` 等业务事件，由父页面处理。组件不修改父页面传来的对象，不通过 `getApp()` 或 `selectComponent()` 随意操作其他模块的状态。

`data` 只存渲染需要的字段。列表更新按需要合并 `setData`；WXML 只做条件和列表展示，复杂计算、单位转换及格式化在 TS 中完成。列表使用稳定业务 ID 作为 `wx:key`。

底部自定义 TabBar 的每个页面实例独立。四个 Tab 页在 `onShow` 调用 `syncTabBar(this)` 同步选中项；判断是否跳转使用实际路由，不依赖可能陈旧的组件 `data.value`。不要在 `switchTab.success` 中把目标路由写入离开页面的 TabBar 实例。回归用例见 `tests/tab-navigation.cjs`，覆盖多轮往返、程序跳转与失败重试。

## 5. Service 契约与 Mock 替换点

第一步先定义页面需要的业务模型，再实现异步 Mock；保持和未来网络调用相同的返回方式。下面是**设计示意**，按文件拆分使用，不是本轮新增的运行代码：

```ts
// models/fitness.ts
export interface ReportQuery {
  academicYear: string // 学年标识，具体口径待确认
}

export interface FitnessReportSummary {
  id: string
  academicYear: string
  totalScore: number | null // null 表示暂无总分；0 是有效数字
}

export interface FitnessService {
  getReports(query: ReportQuery): Promise<FitnessReportSummary[]>
}
```

```ts
// services/mock/fitness.mock.ts
import type {
  FitnessReportSummary,
  FitnessService,
} from '../../models/fitness'

const samples: FitnessReportSummary[] = []

export const mockFitnessService: FitnessService = {
  async getReports(query) {
    return samples
      .filter((report) => report.academicYear === query.academicYear)
      .map((report) => ({ ...report }))
  },
}
```

```ts
// services/fitness.service.ts
import type { FitnessService } from '../models/fitness'
import { mockFitnessService } from './mock/fitness.mock'

export const fitnessService: FitnessService = mockFitnessService
```

目前这一处绑定已足够形成替换点。接真实数据时实现同一接口，调整此入口；只有同时维护多种环境时，才在 `config/data-source.ts` 集中声明数据源。不能在各个页面散布 `if (useMock)`，也不能将尚未实现的真实数据模式静默回退到 Mock。

服务以 `Promise<T>` 返回成功值；调用失败时 reject，页面负责 `try/catch` 并选择展示。真实接入时再统一错误类型，例如网络错误、未认证、无权限和服务异常；Mock 应能提供成功、空数据、失败以及缺测样本。不要捕获所有异常并返回 `[]`，否则故障会被误当成“没有成绩”。

Mock 返回值应避免共享可变对象。上面摘要示例只有基本类型字段，可浅拷贝；后续存在嵌套成绩数组时，需构造独立结果或按实际结构复制，不让调用方修改固定样本。

页面状态至少区分 `loading`、`success`、`empty`、`error`。切换学年后，按当前请求序号检查结果：旧请求的成功、失败及 `finally` 都不能覆盖新查询的状态；页面卸载时失效序号，并按需取消网络请求。重试保留当前筛选条件。

## 6. TDesign 的使用约定与 npm 流程

TDesign 官方推荐 npm 接入，在页面或组件 JSON 的 `usingComponents` 中声明组件，例如按钮使用 `tdesign-miniprogram/button/button`。[TDesign 官方安装与组件使用说明](https://github.com/Tencent/tdesign-miniprogram/blob/develop/packages/tdesign-miniprogram/README.md)

本项目中，按钮、输入、选择器、加载、弹窗、提示等基础 UI 优先使用 TDesign。只有有明确体测业务语义且需要复用时，才封装自己的业务组件。避免为每个 TDesign 组件套一层没有业务价值的包装。

最小接入示例：

```json
{
  "usingComponents": {
    "t-button": "tdesign-miniprogram/button/button"
  }
}
```

```xml
<t-button theme="primary" bind:tap="onQuery">查询成绩</t-button>
```

组件路径按实际组件的文档和已安装版本核验，不引用 `node_modules/`，不使用 Web 版 TDesign 的组件 API。优先在使用处注册组件；主题与公共间距集中约定，页面样式保持局部。定制 TDesign 时优先使用组件公开的属性、样式变量和外部样式类，避免依赖组件内部节点结构。

根目录安装依赖、`miniprogram/` 存放源码是允许的布局。对应的手动 npm 构建关系应合并到根目录 `project.config.json` **现有的** `setting` 中：

```json
{
  "packNpmManually": true,
  "packNpmRelationList": [
    {
      "packageJsonPath": "./package.json",
      "miniprogramNpmDistDir": "./miniprogram/"
    }
  ]
}
```

这是 `setting` 内的片段，不是替换整个项目配置的内容。npm 安装、微信 npm 构建、小程序编译是不同步骤：根目录 `npm install` 安装依赖后，在微信开发者工具选择“工具 → 构建 npm”，产物应位于 `miniprogram/miniprogram_npm/tdesign-miniprogram/`，再编译小程序。依赖变化后重新构建，不手动编辑产物。[微信官方 npm 支持文档](https://developers.weixin.qq.com/miniprogram/dev/devtools/npm.html)

不要将 TDesign 自身仓库的 `npm run dev` 示例照搬成本项目命令；当前项目不是组件库源码仓库，也不是 Vite/Webpack 应用。

当前配置中 `componentFramework: glass-easel` 和 `skylineRenderEnable` 是不同概念；是否实际使用 Skyline 要看渲染器配置及工具运行情况。不要为 npm 路径问题同时切换渲染器、编译模式或基础库。基础库与组件兼容性最终要在开发者工具及真机核验，不能只根据文件存在就声称渲染通过。

## 7. 后续真实数据接入

平台提供 `wx.request`，响应含 HTTP 状态和返回数据；云调用具有自己的 API 与响应结构。[微信官方网络 API 类型](https://raw.githubusercontent.com/wechat-miniprogram/api-typings/master/types/wx/lib.wx.api.d.ts)、[微信官方云 API 类型](https://raw.githubusercontent.com/wechat-miniprogram/api-typings/master/types/wx/lib.wx.cloud.d.ts)

本项目保留以下替换方式，当前均不实现：

| 数据来源 | 后续 Service 内部实现 | 页面影响 |
| --- | --- | --- |
| FastAPI 或普通 HTTPS 接口 | 用 `wx.request` 封装请求；检查 HTTP 状态和业务结果；把 DTO 转换成业务模型 | 继续调用同一个 Service 方法 |
| 云函数 | 用 `wx.cloud.callFunction`；校验并映射 `result` | 同上 |
| 云托管 | 按部署入口选择 `wx.cloud.callContainer` 等云调用方式或合法 HTTPS 接口 | 同上 |

不要提前将三种实现都写好。选定接入方式后，再加入相应请求封装、域名或云环境配置、超时、认证及必要错误映射。生产请求的域名、HTTPS 和云环境要求以接入时的平台文档为准。TypeScript 类型声明不会验证运行时响应，适配层必须检查关键字段。

页面不保存后端地址、云环境标识或原始鉴权响应。后续的认证状态由明确模块管理；本地学号输入或 Mock 开关都不构成真实身份验证，服务端仍需决定学生可查看的数据范围。

## 8. 体测领域数据约定

以下是本项目待落实的约束，不能用演示数据代替业务确认：

- 明确“学年”“测试日期”“年级”“测试批次”的含义；学号、报告 ID 使用字符串，不丢失前导零。
- 单项成绩保留数值、单位和测试状态。跑步时间若采用秒，应在模型中写清楚；展示为分秒的转换集中在格式化函数中。
- `0`、`null`、缺测、免测、未公布及补测是不同含义。不要用 `value || '--'` 展示成绩；用明确的空值检查。
- 原始测量值、单项分数、总分和等级分别建模，不能用一个 `score` 字段混装。
- 未提供性别、年级、评分标准版本及项目规则时，不自行计算“优秀/良好/及格”等结论。演示等级和总分如需出现，必须明确是 Mock，不宣称已实现权威评分。
- 查询权限、学生绑定方式、缺测文案和跨学年汇总规则，需要产品方案确认。当前没有后端数据契约，不预设真实接口路径及响应结构。

建议先完成“选择学年 → 查看记录 → 查看单次体测及单项详情”的最小查询流程；是否需要身份绑定、趋势图、通知、个人中心等，等设计方案确认后再决定。

## 9. 后续开发检查单

1. 修改前先读本文件及现有页面、配置；不把推荐目录误认为已实现功能。
2. 先确认本次页面及数据口径，再补业务类型、异步 Service 和 Mock，最后连接页面与组件。
3. 页面只通过 Service 取数据；基础 UI 优先 TDesign，业务组件通过属性和事件通信。
4. 保持 TS 严格检查，新增事件使用准确类型；避免以 `any`、随意类型断言掩盖错误。
5. 检查 loading、空数据、错误重试、缺测、零分、长文本及快速切换学年的行为。
6. 配置及 JSON 可解析，页面在 `app.json` 注册，组件在使用处声明；npm 构建产物位置正确。
7. 在微信开发者工具编译并检查控制台，再验证真机布局与交互。静态检查、npm 构建、模拟器运行、真机验证分别说明结果，不混为“全部通过”。
8. 新增业务逻辑时按实际风险验证：纯格式化、映射和竞态等有行为价值的逻辑可测试；不为文档和简单配置引入测试框架。
9. 不改生成的 `miniprogram_npm`，不为单页需求增加无必要依赖；记录后续尚未确定的产品及接口事项。

## 10. 资料核验说明

本次于 2026-11-21 联网检查了 TDesign 官方仓库及微信官方 `api-typings`，并与本地安装包、平台声明和项目源码交叉核对。微信开发者文档网页在当前检索工具中无法打开，TDesign 文档站请求超时；文中保留相应官方入口，涉及生命周期、状态更新和 API 签名的可读依据使用官方源码。npm 构建和实际渲染是否成功，以本次项目检查记录及开发者工具结果为准。

可继续查阅：[微信页面文档](https://developers.weixin.qq.com/miniprogram/dev/framework/app-service/page.html)、[组件生命周期](https://developers.weixin.qq.com/miniprogram/dev/framework/custom-component/lifetimes.html)、[组件事件](https://developers.weixin.qq.com/miniprogram/dev/framework/custom-component/events.html)、[TDesign 小程序文档](https://tdesign.tencent.com/miniprogram/overview)。

## 11. 本次检查和 npm 修复记录

2026-11-21 完成本轮检查；未开发业务页面，也未增加 npm 依赖。

| 检查项 | 结果 |
| --- | --- |
| 依赖安装 | `npm ls --depth=0` 通过；TDesign 实际版本 `1.18.0`，平台类型包 `2.12.0` |
| 原始 npm 路径配置 | 手动映射关闭、映射列表为空；与依赖在根目录、源码在子目录的布局不匹配 |
| 配置修复 | 仅在现有 `setting` 中启用 `packNpmManually`，将根目录 `package.json` 映射到 `./miniprogram/`；私有配置没有覆盖这两项 |
| 路径验证 | 以 Node 断言确认有效配置中的输入、输出匹配实际目录；修复前断言失败，修复后通过 |
| 组件源文件 | button、icon、loading、cell、cell-group、empty、toast 的 JS/JSON/WXML/WXSS 文件齐全；这是安装完整性检查 |
| TypeScript 静态检查 | 使用本机开发者工具内置 TypeScript `4.1.2` 编译器 API、现有 `tsconfig.json`、`noEmit` 检查 14 个输入文件，0 诊断；没有安装新编译器 |
| 实际 npm 构建 | 已尝试开发者工具 CLI；工具服务端口关闭，构建未完成，未生成 `miniprogram_npm` |
| 模拟器和真机 | 尚未验证；当前页面仍是初始化模板，没有注册或渲染 TDesign 组件 |

接下来在微信开发者工具中按顺序验收：

1. 以仓库根目录 `wechat_pro/` 打开项目，确认读取到修改后的 `project.config.json`；若工具仍保留旧配置，重新打开项目。
2. 当前依赖已安装，不需要重复安装。新环境按锁文件执行 `npm ci`，依赖仍安装在根目录。
3. 选择“工具 → 构建 npm”，确认生成 `miniprogram/miniprogram_npm/tdesign-miniprogram/button/button.json` 等产物。
4. 点击“编译”，确认现有页面和控制台无编译错误。
5. 后续业务页面接入时，使用第 6 节的 `t-button` 最小示例并定义对应点击方法，验证显示及点击回调；再检查其他组件和真机表现。仅编译当前模板还不能证明 TDesign 已渲染通过。

通过开发者工具菜单构建 npm 不需要为本次检查开启 CLI 服务端口。以后确实需要命令行自动化时，再按微信工具的设置流程启用。
