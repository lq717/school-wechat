# 七项审查问题的定向修复与验证

状态：用户已通过“更新，继续验证”授权本轮更新。auth、checkin、admin 已更新并恢复 Active，管理端新脚本与首页已发布。未迁移数据库、未导入正式数据，原有密钥、角色、网络、TLS 与连接池保持不变。云端验证结果见 `review-release-result-2026-11-29.json`。

## 修复对应关系

| 审查项 | 最终行为 | 主要文件 |
| --- | --- | --- |
| P1 手动与扫码签到限制不一致 | 后端在场次锁持有期间检查 open；暂停、关闭场次均拒绝新签到，失败不写状态或审计；已成功签到的重复请求仍返回原结果 | cloudfunctions/backend/admin.ts |
| P1 UID关联覆盖停用 | 请求必带账号 version，远端查询后在行锁内核对；关联保留 disabled，启用走独立操作 | cloudfunctions/backend/auth.ts、shared/auth.ts、admin-web/src/services/management.ts、admin-web/src/views/Accounts.vue |
| P1 成绩导出列错位 | 按项目 ID 固定映射八列，缺项留空，男女力量/耐力分别选对应项目 | admin-web/src/views/Results.vue |
| P1 导入与存储精度不同 | 预览、确认和修订共用三位小数校验，评分前拒绝超精度值；旧预览在确认时也受校验 | cloudfunctions/backend/validation.ts、imports.ts、revisions.ts |
| P2 取消截止字段错误 | 使用 cancelUntil，与签到截止一起统一显示上海时间，独立于 bookingDeadline | miniprogram/pages/booking-confirm/booking-confirm.ts、booking-confirm.wxml、miniprogram/utils/booking-view.ts |
| P2 多轮次改约原预约错配 | 按 bookingId 找原预约，日期/场次候选限定同轮次，退出改约恢复全量候选，后端跨轮拒绝继续保留 | miniprogram/pages/sessions/sessions.ts |
| P2 Web预约全量与逐条查询 | 页面调用已有 getBookingPage，数据库筛选、计数、LIMIT/OFFSET、批量学生装配；导出按100条批次取完整筛选名单 | admin-web/src/views/Bookings.vue、cloudfunctions/backend/admin.ts |

仅保留旧全量接口兼容其他调用方，Web 预约页面不再调用 getBookings；没有重构接口或新增数据库对象。服务端分页保持原“已签到”分类对历史结束状态的兼容，避免切换接口后静默改变筛选口径。

精度校验没有沿用带宽松容差的乘1000判断：该判断仍可能放过 `6.700000001` 并改变评分档位。现在检查 `Number(value.toFixed(3))===value`，在既有限值内拒绝会被三位小数存储改变的值，未对输入静默舍入。

## 复现与验证证据

- 后端新增用例先复现了关闭签到成功、UID竞态覆盖停用、缺少版本仍接受、超精度导入和旧预览确认的问题；修复后通过。
- 58项后端测试全量通过，包括预约并发、幂等、锁顺序、满场改约、审计失败回滚、权限及SQL集成。新增的非空预约分页测试验证25条记录按20/5分页、筛选先于分页，以及每页学生信息仅一条批量查询。
- 小程序 TypeScript 与既有页面回归通过，新增了较早预约改约、同轮候选、退出改约及独立取消截止的用例。
- 管理端共25条浏览器用例：全量首轮24条通过；原有一个筛选断言错误地假定指定学生必在分页第一页，已先缩小到已知名单再验证状态，复测通过。新增跨页导出测试同时确认150条名单完整导出、不限于当前20条页面、不重复；分页与筛选复测2/2通过。
- 浏览器下载实际CSV验证：男性八项为172/62/3800/7.8/18/230/12/245；女性八项为162/52/3000/8.8/18/185/40/235，不再被 item_code 排序打乱。
- 管理端生产构建成功，实际网关地址检查通过；本地测试地址和测试密码未进入生产构建。
- 新增 `cloudfunctions/tests/miniprogram-sql-flow.test.cjs`，页面处理器 → 正式 Service → 正式业务后端 → PGlite 形成完整闭环：密码登录、预录学生、预约、同请求重放、改约、取消、再次预约、关闭场次自动签到被拒绝、开放后的手动签到及重复扫码、防重复审计、成绩导入发布、学生预约/成绩/成绩详情及越权拒绝。此用例单独通过，连同上述58项合计59项。

小程序SQL闭环仅替代微信运行时API和平台认证传输，所有业务与SQL使用正式实现；它不等于真实微信授权、摄像头或当前云端新版本验证。用户已决定不再要求人工真机验收，不将未执行项写成通过。

最后按 CloudBase 代码复核技能检查了身份边界、参数契约、SQL与数据安全：版本由服务端再校验；没有自签Token、扩大角色、开放客户端数据库、回显headers/env、变更TLS或连接池。保留 Node.js pg.Pool max=2、既有事务/迁移机制。

## 具体发布范围（已授权并完成）

发布清单与SHA256：`docs/review-fixes-release-2026-11-29.json`。

1. 仅更新 auth、checkin、admin 三个业务函数代码，部署目录为 `cloudfunctions/dist/auth`、`cloudfunctions/dist/checkin`、`cloudfunctions/dist/admin`；评审代码zip位于 `cloudfunctions/dist/review-fixes-20261129/`。包携带公开CA和现有依赖锁文件，不含本地.env、密码、Token或私钥。打包前已逐字核对新旧 package-lock.json 和 package.json，依赖一致，更新包复用原云端 node_modules；未升级依赖。
2. 保留函数的环境变量、密钥、角色、网络、内存、运行时、日志配置和 pg.Pool max=2；代码更新可能有短暂冷启动。
3. appointment、fitness 两个函数无需本轮代码更新；本地通用打包器生成五个目录不代表将部署全部五个。
4. 管理端先上传 `assets/index-CYUtqZKl.js`，再更新根 `index.html`。CSS与已发布哈希一致，不删除旧资源、`__auth/`、已有网关或静态目录。
5. 小程序使用本轮本地页面代码，待后端新版本生效后运行微信开发者工具真实云调用闭环；如需新增联调记录，只使用明确标记的少量非正式数据，不覆盖正式记录。生成新预览仅用于开发测试，不上传发布版本或提审。

先更新后端再更新管理端；安全契约变更后，旧缓存Web在关联UID时可能收到INVALID_ARGUMENT，需要刷新页面。不允许为了兼容旧缓存而取消版本检查或自动启用账号。

本轮无需SQL迁移或任何历史数据修复。修复前已确认的历史成绩不自动重算；若以后发现历史总分不一致，需先审计并另行确认数据修订。

并发配额及自定义资源点预警按用户最新指示暂不处理，未将未生效配置改记为成功，也不重做基础设施审查。

## 本轮云端验证完成

2026-11-29 已按授权完成三个函数及管理端更新，29项实际云端及页面验证全部通过，四个独立非正式测试场次已关闭并回查。完整结果见 [云端更新与验证记录](review-release-result-2026-11-29.md)。小程序开发预览已生成，未上传正式版本或提审。
