# analysis · 学生体质健康分析引擎

> 这个目录是从主项目中拆出来的**群体分析层**。
> 主项目负责「谁预约、谁测了、每人多少分」；
> 这一层负责「这批人整体怎么样、问题在哪、该怎么办」。

---

## 一、和主项目的关系

```
   主项目（miniprogram / admin-web / cloudfunctions）
        │
        │  PostgreSQL: fitness.students / fitness_reports / report_items
        ▼
   ┌──────────────────────────────────────────┐
   │  analysis（本目录）                       │
   │  ① 从主项目数据库导入成绩                  │
   │  ② 做群体分析                              │
   │  ③ 产出 JSON / 单文件 HTML                 │
   └──────────────────────────────────────────┘
        │
        ▼
   前端直接读文件渲染
```

**当前交付方式：** 分析结果是一份 JSON 文件，前端读文件渲染。

```
data/export/frontend.json        聚合数据，可公开（约 17 KB）
data/export/frontend_full.json   含个人数据，需服务端按身份过滤
output/体测数据分析.html          单文件展示页，双击打开，不联网
```

群体分析仍离线执行。个人分析经专用表导入并由 fitness 云函数按报告归属下发，见 [后端接入](docs/后端接入补丁.md)。

---

## 二、和主项目的评分口径（重要）

主项目已有自己的评分引擎（`miniprogram/domain/scoring.ts`），
而且**比这一层细**：

| 项 | 主项目 |
|---|---|
| 标准分 | Σ(单项得分 × 权重/100) |
| 加分项 | 引体向上超档 +n；仰卧起坐 / 跑步阶梯加分 |
| 总分 | 标准分 + 加分，**最多 120** |
| 等级 | **按含加分的总分**判 60 / 80 / 90 |
| 可评定 | **所有计分项都测完**才出总分，否则为空 |
| 老师复核 | `review_score` / `review_bonus` / `review_reason` 会覆盖原分 |

**所以这一层不重算分数，直接用主项目算好的。**

原因：重算会得到不同的分（他们没有加分、我们也没有），
老师会问「到底哪个对」，而这个问题没法回答。

---

## 三、怎么跑

### 3.1 装依赖

```powershell
pip install -r requirements.txt
```

依赖很小：pandas、openpyxl、xlrd、python-docx、matplotlib、psycopg。

### 3.2 方式 A：从主项目数据库导入（推荐）

```powershell
python tools\import_school.py --dsn "postgresql://user@host:5432/dbname"
```

可选参数：

```powershell
--batch <batch_uuid>     只导某个批次（一次分析一批）
--out <path>             指定输出路径
```

环境变量 `FITNESS_SCHOOL_DSN` 可以代替 `--dsn`。

**这个工具做的映射：**

| 主项目 | 本层 |
|---|---|
| `r.student_no_snapshot` | 学号 |
| `name_snapshot` | 姓名 |
| `sex_snapshot` `male`/`female` | 男 / 女 |
| `college_year` 1-4 | `g12`（1-2）/ `g34`（3-4） |
| `total_score`（0-120） | 总分（原样保留） |
| `grade` | 等级（**直接信他们的字段**） |
| `total_score IS NULL` | 等级 = 无法评定 |
| `report_items.score`（有 `review_score` 则优先） | 明细得分 |
| `height` + `weight` | 现场换算 BMI（照抄他们的规则） |

产出 `data/analysis/analysis.json`，格式与我们原有管线**完全一致**，
所以下游全部不用改。

### 3.3 方式 B：从 Excel 原始表格跑

```powershell
$env:FITNESS_RAW_DIR = "D:\某批次数据"    # 指到具体批次，不要指上一级
python src\agent0_router.py "分析一下"
```

**注意**：只支持「长表」格式（一行一条成绩，含 学号/测试项/成绩/测试日期）。
主项目导出的是**宽表**（一行一个学生，各项目是列），这种方式读不了 ——
用上面的方式 A。

### 3.4 出交付物

```powershell
python tools\export_frontend.py --with-students   # 出 frontend.json
python tools\make_dashboard.py                    # 出单文件 HTML 仪表盘
```

### 3.5 交互式问答（可选）

```powershell
python src\agent0_router.py
```

输入「加载」后可以问：

```
多少人不及格
哪个项目最差
哪些孩子需要重点关注
想让及格率提高5个点，该抓哪个项目
训练计划呢
为什么这么差
```

支持 16 种查询意图，其中 9 种由大模型组织回答。

---

## 四、设计原则

### ① 数字必须由代码算，模型只负责组织语言

模型输出的每个数字，都必须在代码算好的数据里出现过。
越界就整段作废、回落到模板。

### ② 答不好必须能退回

模型超时 / 报错 / 数字越界 / 输出空 → 回落模板。
**永远不能因为模型坏了就没答案。**

### ③ 数据不了的地方就说答不了

比如「练一个月能提高多少」—— 没有训练记录，答不了。
宁可说「这个数据看不出原因」，也不编一个原因。

### ④ 不重复算分

分数用主项目的。这一层只做群体分析。

---

## 五、目录说明

```
src/
  agent0_router.py   调度中控（意图识别 + 自然语言问答）
  agent1.py          数据清洗（Excel 路线）
  agent2.py          国标评分 + 短板识别（Excel 路线）
  agent2b_trend.py   纵向趋势
  agent3.py          训练方案生成
  agent4_narrative.py 解读文案
  ingest.py          外部数据导入（兼容多种导出格式）
  answer.py          模型回答层
  datasource.py      数据源/输出适配器（本地文件 / PostgreSQL）
  s0_anonymize.py    脱敏
  llm.py             模型调用（ollama / deepseek / 离线规则）

tools/
  import_school.py   ★ 从主项目数据库导入（方式 A）
  export_frontend.py 导出前端数据
  make_dashboard.py  生成单文件 HTML 仪表盘
  verify_router.py   回归测试（253 项）
  verify_llm.py      模型层验证（10 项）
  make_fixture.py    生成测试夹具
  make_report.py     生成 Word 报告

data/standards.json  《国家学生体质健康标准（2014年修订）》评分表
sql/                 PostgreSQL 表结构（Excel 路线用，接主项目时不需要）
docs/                架构图、数据库设计、前端对接清单
```

---

## 六、这个目录里没有什么

```
✗ 学生数据      一律不带（原始、脱敏、派生全部排除）
✗ 依赖包        libs/ 不带，用 pip 装
✗ 产物          output/ 不带，跑一遍就有了
```

---

## 七、验证

```powershell
python tools\verify_router.py    # 253 项，逻辑（自动关模型，结果可复现）
python tools\verify_llm.py       # 10 项，模型层（需要模型在线）
```

导入适配器已用「按主项目 DDL 重建的测试库」验证过：
10 名学生 / 2 个批次 / 20 条报告 / 160 条明细，覆盖
复核改分、BMI 换算、无法评定、加分项、总分为空等场景。

个人数据必须从主系统导入，保留 report_id、batch_id 和报告版本，再运行 agent3.py、export_personal.py、to_csv_for_import.py。缺少报告标识时禁止按日期导入；同日多批次分别保留。
