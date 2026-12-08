# 免测申请功能（exempt application）

> 分支：`feat/exempt-application`　状态：已实现，待评审
> 范围：学生整次体测免测申请、材料上传、教师双端审核、按 60 分生成成绩。

## 1. 业务口径

附件区使用当前 TDesign Upload 的 `theme="list"`，关闭添加入口和预览；只传文件名、大小，不传缩略图或访问地址。图片与 PDF 保留各自选择方式，共用互斥上传锁、分别标记当前上传类型，只有当前按钮转圈；上传/提交时禁用删除与重复选择。最多 5 份、单份 10MB，前端测试覆盖上传状态、文件列表、删除及失败恢复。本地开发后端暂未实现附件存储，选择前明确提示，不生成虚假云文件 ID；云端上传链路仍待真实环境验收。

### 2026-12-01 学生端界面与代入查看

学生端采用深绿说明区、浅灰背景、白色分区表单，增大正文和操作间距，沿用 TDesign 单选、文本域、附件单元格及状态标签。超级管理员代入时展示只读提示，禁用表单并隐藏附件上传、删除和撤回入口；方法入口也拦截上传、提交和撤回。

查询接口仍携带代入身份，不切换成原管理员身份绕过权限。若免测查询收到旧版服务的“代入查看为只读”拒绝，保留页面结构、显示服务更新提示，不将错误伪装为真实空记录。源码 `backend/impersonation.ts` 已允许 `getExemptRounds`、`getMyExemptions` 只读动作；线上若仍拒绝，需另行发布包含白名单的云函数。本次未部署云环境。

| 项 | 结论 |
| --- | --- |
| 粒度 | **整次体测免测**，不按单项拆分 |
| 申请对象 | 某一次体测轮次（`test_rounds` 的一条），不是学年、不是成绩报告 |
| 通过后成绩 | 报告级 `standard_score=60`、`bonus_score=0`、`total_score=60`、`grade='及格'`；逐项 `status='exempt'`、单项分 `NULL` |
| 次数 | 大一大二每学年 1 次、大三每学年 2 次、**大四不安排体测**（不可申请） |
| 审核人 | `administrator`（`checkin_staff` 只能查看，不能审批） |
| 通知 | ① 站内角标（手机工作台待审数、管理端待审计数）② 微信订阅消息（待接入） |

### 60 分为何落在报告级

`report_items` 现有三条 CHECK 决定了「免测」项无法携带分数：

```sql
CHECK (status = 'measured' OR score IS NULL)
CHECK ((status = 'measured') = (measured_value IS NOT NULL))
-- 0004: review_score 非空时要求 status = 'measured'
```

因此免测只写报告级总分，单项保持 `exempt` + `NULL`，学生端在成绩详情里以「免测」呈现，并在总分处标注「整次免测，按 60 分认定」。这样不需要修改任何既有约束。

## 2. 数据模型

### 新增列

| 表 | 列 | 用途 |
| --- | --- | --- |
| `test_rounds` | `sequence smallint` (1–2) | 区分同一学年第几次体测，供次数规则校验 |
| `result_batches` | `round_id uuid` (可空) | 让批次能精确挂到轮次；历史批次留空 |
| `result_batches` | `kind text` (`import`/`exempt`) | 区分正常成绩批次与免测认定批次，`kind='exempt'` 在 `round_id` 上唯一 |
| `fitness_reports` | `source text` (`import`/`exempt`) | 前端与统计可区分免测报告 |

### 新增表

- `exempt_applications`：申请主表，`(student_id, round_id)` 在 `pending/approved` 状态下唯一
- `exempt_attachments`：附件，保存云存储 `file_id`，不对外暴露
- `exempt_events`：状态流转事件流（submit / withdraw / approve / reject）

申请与附件、事件均开启 RLS，仅 `fitness_runtime` 可读写。

## 3. 状态机

```
pending ──approve──→ approved（生成免测报告，取消该轮 reserved 预约）
   │
   ├──reject──→ rejected（学生可重新提交，复用同一 round）
   └──withdraw─→ withdrawn（学生撤回，仅 pending 可撤）
```

通过和驳回都**必须**填写 `review_reason`（数据库 CHECK 强制）。

## 4. 年级与次数规则

学生年级会随学年漂移，直接用当前 `college_year` 判断历史轮次会错，因此按轮次所属学年反推：

```
入学学年 enrollYear = 当前学年起年 - (当前 college_year - 1)
该轮次时年级 grade  = round.academic_year_start - enrollYear + 1
```

允许规则（`sequenceAllowed`）：

| grade | 允许 |
| --- | --- |
| 1、2 | 仅 `sequence = 1` |
| 3 | `sequence = 1` 或 `2` |
| ≥ 4 | 不允许（大四不体测） |

另外两道前置条件：

1. **只允许当前学年**：`round.academic_year_start` 必须等于当前学年起年（9 月为界），避免提前申请下学年批次或回补往年。
2. **轮次必须带 `sequence`**：管理端「场次配置 → 新建测试轮次」已提供「本学年第几次」选项（默认 1），`createRound` 会校验取值只能是 1 或 2。

学年以 9 月为界，与 `validation.academicYear` 口径一致。

## 5. 上传链路

```
wx.chooseMedia（图片）/ wx.chooseMessageFile（PDF）
  ↓ 客户端预校验：≤5 个、单个 ≤10MB、pdf/jpg/png
wx.cloud.uploadFile  cloudPath = exempt/{studentId}/{timestamp}-{n}.{ext}
  ↓ fileID
submitExemption → 服务端二次校验：fileID 的首两段必须为 exempt/{当前学生}、MIME 白名单、大小与数量
  ↓
审核端 getExemptionDetail → 云函数用 @cloudbase/node-sdk getTempFileURL 签发 5 分钟临时链接
```

存储桶保持私有；教师只能拿到短时链接，`fileID` 不返回前端。未配置 `TCB_ENV` 时降级为不返回链接，页面提示「链接生成失败」，不影响审核动作。

## 6. 审核事务（approve 分支）

1. `administrator(actor)` 校验
2. `SELECT ... FOR UPDATE` 锁申请行，校验 `version`；通过审核还锁学生行，与成绩导入和预约共用串行边界
3. 取学生 `sex` / `college_year`，缺任一报 `EXEMPT_PROFILE_INCOMPLETE`
4. 原子复用/创建 `kind='exempt'` 批次（`published=true`，`published_by=审核人`，`round_id` 关联轮次）
5. 插入 `fitness_reports`（`source='exempt'`，60/0/60，及格）；同批次同学籍已存在则报 `EXEMPT_REPORT_EXISTS`
6. **再次校验该轮次是否已有 `source='import'` 的成绩**——提交到审核之间可能已导入成绩，冲突则报 `EXEMPT_HAS_REPORT` 并回滚
7. 插入 8 行 `report_items`（身高、体重、肺活量、50 米、坐位体前屈、立定跳远 + 按性别的力量/耐力项），全部 `exempt`
8. 取消该生在该轮次的 `reserved` 预约，释放场次名额，写取消审计事件；预约服务拒绝已获批免测学生再次预约该轮次
9. 更新申请状态与理由，写 `exempt_events`

## 7. 接口清单（复用现有五个云函数）

学生动作通过 `appointment`，教师动作通过 `admin` 调用；不新增 `exempt` 云函数或 HTTP 路由。各动作仍执行学生归属或管理员角色校验。

| 动作 | 调用方 | 权限 |
| --- | --- | --- |
| `getExemptRounds` | 学生 | 登录 + 已绑定学生 |
| `submitExemption` | 学生 | 同上 |
| `withdrawExemption` | 学生 | 同上，仅本人 |
| `getMyExemptions` | 学生 | 同上 |
| `getExemptionPage` | 教师 | `administrator` |
| `getExemptionDetail` | 教师 | `administrator` |
| `reviewExemption` | 教师 | `administrator` |

## 8. 页面

| 端 | 文件 | 说明 |
| --- | --- | --- |
| 学生 | `miniprogram/pages/exempt-application/` | 选轮次、填原因、上传材料、查看进度、撤回 |
| 学生 | `miniprogram/pages/profile/profile.wxml` | 「我的」页新增入口 |
| 教师（手机） | `miniprogram/admin/pages/exempt-review/` | 列表 + 详情 + 通过/驳回 |
| 教师（手机） | `miniprogram/admin/pages/workbench/` | 工作台入口 + 待审核条数 |
| 教师（电脑） | `admin-web/src/views/Exemptions.vue` | 表格 + 抽屉材料预览 + 审核弹窗 |

## 9. 已知限制

1. **微信订阅消息未接入**：`requestSubscribeMessage` 与云函数 `subscribeMessage.send` 需要小程序后台配置模板 ID，本次只实现站内角标（`pendingTotal`）。
2. **历史批次无 `round_id`**：升级前的 `result_batches` 记录 `round_id` 为空，不能自动判断所属轮次，须由管理员核实后补关联。新成绩导入必须选择所属轮次并校验学年；确认导入再次检查该轮次是否已认定免测。旧导入预览没有轮次时须重新预览。
3. **附件大小由客户端上报**：服务端未对云存储对象做 stat 校验，理论上可绕过大小限制（仍受 MIME 与路径前缀约束）。
4. **PDF 预览依赖 `wx.openDocument`**：需要在真机验证临时链接可下载。
5. **未接入学院级数据隔离**：当前所有 `administrator` 都能看到全部申请；需求文档中的「学院管理员仅见本院」属于后续角色改造，不在本次范围。

## 10. 回归验证与复跑

2026-12-01 评审修复覆盖以下链路：

- 三端 Service 使用现有 `appointment` / `admin` 函数；身份解析后校验学生归属和管理员权限。
- 通过审核生成报告级 60 分，并通过成绩 API 返回 `source` / `scoringVersion`。共用评分器仅对服务器认定的整次免测返回 60 分、及格和认定说明；普通单项免测不会自动获得总分。
- 成绩导入选择轮次，服务端验证轮次与学年；导入和免测认定双向拦截冲突，确认阶段重新检查。
- 免测认定后取消当前预约并保留审计记录；服务器拒绝重新预约同一轮次。
- 免测报告可撤回发布后重新发布；不允许通过单项成绩修订修改整次认定。共享免测批次原子复用并更新版本。
- 申请撤回、驳回后重新提交、他人撤回与过期版本保护。

在 `cloudfunctions` 目录运行：

```powershell
npm test
npm run build
node scripts/_smoke_exempt.cjs
```

`tests/exemptions.test.cjs` 使用 PGlite 内存 PostgreSQL，执行真实迁移和业务 SQL；仅外部平台 Token 验证由测试替身提供。兼容入口 `_smoke_exempt.cjs` 运行同一组测试，**忽略 DATABASE_URL，不访问真实数据库，不执行全表清理**。不再使用旧的连接外部数据库的冒烟脚本。

小程序与 Web 仍须在部署迁移及函数代码后进行真机和材料预览验收；本次不部署真实环境，也未验证微信订阅消息。
