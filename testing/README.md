# 测试代码归档

这是管理端 / 小程序端的本地测试工程：**一个 mock 云函数 + 10 个测试套件 + OpenAPI 规范 + 测试报告**。

目的是在没有真实云环境的情况下，把「管理端网页 → 接口 → 小程序页面」这条链路完整跑通并验证。

---

## 为什么要有 mock

真实后端依赖 CloudBase Auth + PostgreSQL，本地起不起来。
所以我们按 `cloudfunctions/backend/` 的协议实现了一个内存版 mock：

```
POST /{function}        function ∈ auth / admin / checkin / appointment / fitness
body:   {action, args}
header: authorization: Bearer <accessToken>
响应:   {success:true, data} 或 {success:false, error:{code,message}}
HTTP 状态码恒为 200
```

协议细节见 `openapi/openapi.json` 和 `openapi/接口清单.md`。

---

## 目录

```
testing/
├── server.mjs              mock 云函数主程序（127.0.0.1:8787）
├── extra-handlers.mjs      小程序端新增接口的补丁（预约/免测/代入）
├── real-data.mjs           把分析引擎的真实产出灌进 mock
├── smoke.py                管理端接口冒烟（50 项）
├── mp-probe.py             小程序实际调用的接口（43 个）
├── verify-real.py          分析数据一致性（7 项）
├── role-flow.py            跨身份权限矩阵（320 格）+ 数据流通
├── ui-test.mjs             管理端真实浏览器 UI（35 项，Playwright）
├── admin-logic-test.mjs    管理端异常分支/分页/表单（16 项）
├── mp-ui-sim.mjs           小程序页面逻辑无头模拟（25 项）
├── mp-service-test.mjs     小程序 service 层逻辑（34 项）
├── linkage-extra.mjs       补充链路（25 项，跑真实 backend + PGlite 内存库）
├── ui-states.mjs           管理端界面状态（15 项，加载/空/错/抽屉/分页/小屏）
├── openapi/                OpenAPI 3.1 规范 + 生成与校验脚本
├── docs/                   测试报告、权限矩阵
└── tools/                  辅助脚本（md2docx、云上部署、数据分析生成）
```

### 两个补充套件与既有套件的分工

| 套件 | 打哪里 | 证明什么 |
| --- | --- | --- |
| `role-flow.py` | mock 服务器（8787） | 权限边界覆盖广、协议正确 |
| **`linkage-extra.mjs`** | **真实 `cloudfunctions/backend` + PGlite** | 业务规则在真实代码里也成立（mock 是手写的，后端改了 mock 不会变） |
| `ui-test.mjs` | 真实浏览器 + mock | 8 个页面点得开、不报错 |
| **`ui-states.mjs`** | **真实浏览器 + route 拦截** | 加载/空/错误/抽屉/分页/小屏这些状态对不对 |

`linkage-extra.mjs` 补了 role-flow 没有的 3 条链路：轮次规则（大一 1 次 / 大三 2 次）、驳回重提、学生间数据隔离；另有 3 条与 role-flow 重叠但用真代码复核。

---

## 怎么跑

### 1. 起 mock 后端

```bash
node testing/server.mjs
# 监听 http://127.0.0.1:8787
```

### 2. 起管理端

```bash
cd admin-web
npm install
npm run dev            # http://127.0.0.1:5173
```

管理端需要知道后端地址。在 `admin-web/.env.local` 写：

```
VITE_CLOUD_FUNCTION_BASE_URL=http://127.0.0.1:8787
```

> 这个文件在 `.gitignore` 里，不会被提交。

### 3. 跑测试

```bash
cd testing

# 接口层
python smoke.py
python mp-probe.py
python verify-real.py
python role-flow.py

# 界面层（需要 Playwright：npm i -D playwright && npx playwright install chromium）
node ui-test.mjs
node admin-logic-test.mjs

# 小程序逻辑（不需要微信开发者工具）
node mp-ui-sim.mjs
node mp-service-test.mjs

# 规范层
cd openapi
python validate_spec.py
python contract_test.py
```

每个套件开跑前会自动重置 mock 数据，所以**顺序无所谓、可以反复跑**。

---

## 十个套件各测什么

| 套件 | 项数 | 覆盖 |
| --- | --- | --- |
| `smoke.py` | 50 | 管理端会调用的全部接口 + 权限正反面 |
| `mp-probe.py` | 43 个接口 | 小程序实际调用的接口 |
| `verify-real.py` | 7 | 分析引擎产出与前端数据的一致性 |
| `role-flow.py` | 320 格 + 5 | 66 接口 × 5 身份的越权矩阵、跨身份数据流通 |
| `ui-test.mjs` | 35 | 管理端真实浏览器：页面、数据、写操作提交 |
| `admin-logic-test.mjs` | 16 | 会话失效、接口异常、分页筛选、表单校验 |
| `mp-ui-sim.mjs` | 25 | 12 个小程序页面的 data 组装 |
| `mp-service-test.mjs` | 34 | 会话存储、令牌刷新、错误码转换、代入注入 |
| `validate_spec.py` | 15 | OpenAPI 规范自检 |
| `contract_test.py` | 73 | 按规范逐接口调用并校验返回结构 |

详细结果见 `docs/测试报告.docx`。

---

## 注意事项

**① 部分脚本里写死了本机绝对路径**

因为这套东西是边做边写的，有些脚本引用了 `E:\C++\mock-backend\...` 或 `E:\C++\fitness\data\...`。
换机器跑需要改路径，主要是：

- `mp-ui-sim.mjs` / `mp-service-test.mjs`：`REPO` 常量指向 `school-wechat` 仓库
- `role-flow.py`：从 `openapi/build_spec.py` 读接口表
- `real-data.mjs`：读 `fitness` 仓库的 `data/export/`（未随本仓库提供）

**② 小程序端需要本地 mock 开关**

`miniprogram/services/cloud-client.ts` 里默认走 `wx.cloud.callFunction`（真云函数）。
要让它打本地 mock，需要打上补丁：

```bash
cd <repo 根目录>
git apply testing/tools/cloud-client.dev-mock.patch
```

打完补丁后小程序请求会发到 `http://127.0.0.1:8787`。
还原：`git checkout -- miniprogram/services/cloud-client.ts`

**③ 视觉渲染没有自动测**

当前环境跑不了微信开发者工具（无图形界面），
所以 `mp-ui-sim.mjs` 只验证「页面 data 对不对」，**视觉排版需要人工看**。

**④ 分析数据需要生成**

`real-data.mjs` 依赖分析引擎导出的 `personal.json`。
没有这个文件时，mock 会退化成纯造的数据，`verify-real.py` 会跳过。

---

## 相关文档

- `docs/测试报告.docx` —— 完整的测试报告（10 个套件、发现并修复的问题、覆盖情况、云上部署验证）
- `docs/权限矩阵.json` —— 66 接口 × 5 身份的逐格结果，可人工核对
- `openapi/接口清单.md` —— 66 个 action 的说明、参数、权限