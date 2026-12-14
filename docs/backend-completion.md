# 上云前后端补齐契约

本次只实现云函数及共享契约，不部署环境，不新建前端页面。沿用五个函数和 `{action,args,accessToken}` 信封。

## 接口

所有新增操作仅 administrator 可调用，学生和现场签到员均无权限。

| 函数 | action / args | 行为 |
| --- | --- | --- |
| auth | getAccounts([{page,pageSize,search?}]) | 学校范围内分页，返回 id、username、uid、disabled、version、学生关联和角色；不返回密码或令牌 |
| auth | setAccountDisabled([id,disabled,version]) | 乐观锁启停学校业务权限，禁止自我停用；未关联 UID 的账号不能启用 |
| admin | createRound([{name,academicYear}]) / getRounds([]) | 沿用现有轮次接口；saveSession 输入和返回支持 roundId，多轮次必须明确指定 |
| admin | reviseReport([{reportId,batchVersion,reason,items}]) | 未发布批次内修订已有项目；批次锁与版本校验、评分重算、前后快照审计同事务 |
| admin | getReportRevisions([reportId]) | 返回修订时间、操作人、原因、前后完整报告快照，最多最近100次 |
| admin | setAdminContact([contact]) | 沿用现有接口，auth.getAdminContact 读取同一设置 |
| admin | cleanupExpired([{limit}]) | 单批1至500条过期预览及过期幂等记录；保留已确认任务和业务记录，返回清理数量 |

修订 items 为 `{id,status,value,review?}` 数组（1至8项，不可重复）。status 为 measured/missing/exempt/pending，非 measured 的 value 必须为 null。review 为 `{score,bonus}`，只允许测量完成的计分项目；分数0至100、加分0至10（仅力量和耐力允许加分）。核分原因来自 reason，取消或修改测量值时清除旧核分，必须显式重新提供。身高体重不手工赋分。

## 增量存储

0004 新增 accounts.version、report_items 核分字段、report_revisions 审计表和过期预览索引。核分与原始测量分开存储，报告仍按既有权重合成总分。批次版本在任一报告修订后递增，与发布共用锁顺序：批次 → 报告 → 项目。发布后禁止直接修订，先撤回再修改和重发。

缺测、免测只登记事实，不自动填零或虚构学校免测计分规则；含这些项目的批次保持不可发布。低于表列最低档的实测项目可由管理员依据学校文件显式核分，默认仍为待核分。

清理只处理 expires_at 已到期且未确认的任务，使用行锁跳过正在确认的记录，先删预览行再删任务。已确认任务保留以支持重复确认；预约、成绩、账号、审计均不清理。过期幂等结果清理后，同一 requestId 不再保证重放原响应，客户端应始终为新操作生成新 requestId。

## 错误与接入边界

沿用 INVALID_ARGUMENT、FORBIDDEN、NOT_FOUND、CONFLICT、VERSION_CONFLICT，不新增另一套错误码。停用只阻断本系统业务接口，不删除 CloudBase 身份；重新启用后仍有效的平台会话可继续访问。

Web 账号管理、轮次选择、核分修订、设置入口需由前端调用上述接口；本文件不代表相应页面已经完成。真实 Auth、PostgreSQL 多连接并发、CORS 和微信可信上下文仍需测试云环境联调。

## 上云前执行顺序

1. 在 cloudfunctions 执行 `npm test` 和 `npm run build`，生成五个独立函数产物。
2. 确认数据库备份和测试环境连接后，显式执行 `npm run migrate`，包含新增的 0004。旧迁移无需改写，也不会由请求自动运行。
3. 配置 CloudBase Auth、数据库网络和环境变量，按认证迁移说明初始化首个学校管理员。
4. 三端联调账号启停、轮次预约、签到、导入、核分、发布和学生读取。
5. 过期清理可由管理员调用 admin.cleanupExpired，或运维显式执行 `npm run cleanup`。脚本每次最多清理100条任务和100条幂等记录，输出数量；需多批时重复执行。后续可在运维调度器运行同一脚本，本次不创建定时任务或第六个云函数。

学校核分字段属于服务端可信数据，仅 reviseReport 接受核分输入；CSV 导入不接受 scoreSource 或 review 等字段。前端评分展示使用同一个 evaluateReport，保证学校核分后的单项与总分一致。

## 本地验证（2026-11-26）

- 后端41项自动化测试通过，包含新增账号启停、修订回滚、核分发布与展示一致性、预览及幂等清理检查。
- 小程序 TypeScript 4.1.2、43个页面/组件引用及现有前端回归通过。
- Web 类型检查、生产构建及20项浏览器回归通过，浏览器调用正式业务处理器和本地 PostgreSQL 引擎。
- 初始化、迁移、清理脚本未对任何真实数据库执行；未部署云函数。CloudBase Auth 在测试中使用外部认证替身，仍需真实平台验证。
