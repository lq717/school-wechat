# 免测申请功能（exempt application）

> 分支：`feat/exempt-application`　状态：已实现，待评审
> 范围：学生整次体测免测申请、材料上传、教师双端审核、按 60 分生成成绩。

## 1. 业务口径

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
submitExemption → 服务端二次校验：fileID 必须包含 /exempt/{当前学生}/、MIME 白名单、大小与数量
  ↓
审核端 getExemptionDetail → 云函数用 @cloudbase/node-sdk getTempFileURL 签发 5 分钟临时链接
```

存储桶保持私有；教师只能拿到短时链接，`fileID` 不返回前端。未配置 `TCB_ENV` 时降级为不返回链接，页面提示「链接生成失败」，不影响审核动作。

## 6. 审核事务（approve 分支）

1. `administrator(actor)` 校验
2. `SELECT ... FOR UPDATE` 锁申请行，校验 `version`
3. 取学生 `sex` / `college_year`，缺任一报 `EXEMPT_PROFILE_INCOMPLETE`
4. 找/建 `kind='exempt'` 批次（`published=true`，`published_by=审核人`，`round_id` 关联轮次）
5. 插入 `fitness_reports`（`source='exempt'`，60/0/60，及格）；同批次同学籍已存在则报 `EXEMPT_REPORT_EXISTS`
6. **再次校验该轮次是否已有 `source='import'` 的成绩**——提交到审核之间可能已导入成绩，冲突则报 `EXEMPT_HAS_REPORT` 并回滚
7. 插入 8 行 `report_items`（身高、体重、肺活量、50 米、坐位体前屈、立定跳远 + 按性别的力量/耐力项），全部 `exempt`
8. 取消该生在该轮次的 `reserved` 预约，释放场次名额
9. 更新申请状态与理由，写 `exempt_events`

## 7. 接口清单（云函数组 `exempt`）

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
2. **历史批次无 `round_id`**：升级前的 `result_batches` 记录 `round_id` 为空，「该轮次是否已有正常成绩」对历史数据判断不到，仅对新数据生效。
3. **附件大小由客户端上报**：服务端未对云存储对象做 stat 校验，理论上可绕过大小限制（仍受 MIME 与路径前缀约束）。
4. **PDF 预览依赖 `wx.openDocument`**：需要在真机验证临时链接可下载。
5. **未接入学院级数据隔离**：当前所有 `administrator` 都能看到全部申请；需求文档中的「学院管理员仅见本院」属于后续角色改造，不在本次范围。

## 10. 验收清单

已在本地 PostgreSQL 17.4 上跑通 `cloudfunctions/scripts/_smoke_exempt.cjs`，**25 项全部通过**（2026-11-30）：

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 空库执行迁移 0001–0008 建全表 | ✅ 26 张表 |
| 2 | 大三学生可见当前学年全部轮次（grade 反推正确） | ✅ |
| 3 | 大四学生无轮次（大四不体测） | ✅ 返回 0 条 |
| 4 | 无附件提交被拒 | ✅ `INVALID_ARGUMENT` |
| 5 | 他人目录 fileID 被拒 | ✅ `INVALID_ARGUMENT` |
| 6 | 正常提交成功，附件 fileID 不下发前端 | ✅ |
| 7 | 同一轮次重复提交被拒 | ✅ `EXEMPT_DUPLICATE` |
| 8 | 待审可撤回、撤回后可重新提交 | ✅ |
| 9 | 管理端待审计数正确 | ✅ `pendingTotal=1` |
| 10 | 学生无法调用审核接口 | ✅ `FORBIDDEN` |
| 11 | 审核通过生成 `source='exempt'` 报告 | ✅ |
| 12 | 总分 60 / 加分 0 / 等级及格 / `exempt-60` | ✅ |
| 13 | 写入 8 个测试项且全部 `exempt`、单项分为 NULL | ✅ |
| 14 | 免测认定批次自动创建且 `published=true` | ✅ |
| 15 | 学生成绩页能查到（仅取 published 批次） | ✅ |
| 16 | 重复审核被拒 | ✅ `EXEMPT_STATE_CONFLICT` |
| 17 | 学生端能看到已通过与已撤回记录 | ✅ |
| 18 | 该轮已有成绩时提交被拒 | ✅ `EXEMPT_HAS_REPORT` |
| 19 | 提交后才导入成绩，审核时被拦截 | ✅ `EXEMPT_HAS_REPORT` |
| 20 | 审核通过自动取消该轮 `reserved` 预约 | ✅ `cancelled` |

### 如何复跑

```powershell
cd D:\AI＋体育\school-wechat\cloudfunctions
npm run build                 # 冒烟脚本加载 dist/.build
node scripts/_smoke_exempt.cjs
```

脚本自带数据准备与清理，用 `SMOKE%` / `smoke-` 前缀隔离测试数据，不影响真实记录。**它跳过 CloudBase 登录，直接驱动 `createExemptions().dispatch(actor, ...)`**，因此只覆盖业务规则，不覆盖身份解析链路。
