# 云函数业务契约

当前协议以源码和 shared/contracts.ts、shared/administration.ts 为准；运行与限制见 backend-deployment.md。

## 传输与权限

请求 {action,args,accessToken?}，响应 {success:true,data} 或 {success:false,error:{code,message}}。Web 使用 Bearer；小程序使用云调用 accessToken 字段。旧 sessionToken 拒绝。身份必须由平台核验，不能传 accountId、studentId 或 role 授权自己。

- auth：login(username,password)、refresh(refreshToken)、logout、getSession、getStudent、getAdminContact；管理员可 provisionAccount、linkAccount、resetPassword、getAccounts、setAccountDisabled。
- appointment：getSlots、getSlot、getBookings、getBooking；仅绑定学生可创建、取消、改约、放弃本人预约。
- 学生列表使用 getBookingPage({page,pageSize,status})；日历使用 getSlotBrowser({date?,month?,bookingId?,period,page,pageSize})，返回日期摘要、当日时段页及同轮有效预约关联。均只读本人身份，最大100条，客户端每页20条。
- checkin：getSessions、getBookingPage、findCredential、changeBooking。签到人员可签到，取消仍要求 administrator。
- fitness：getReports、getReport；仅本人已发布成绩。
- 学生成绩页使用 getReportPage({page,pageSize}) 返回摘要，选中后用 getReport 读取一份明细，不自动装载全部报告项目。
- admin：场次、名单、批次、导入、发布、轮次、核分、修订历史及配置；要求 administrator。
- 教师工作台 getWorkbenchPage({page,pageSize})、场次筛选 getSessionOptionPage({page,pageSize}) 允许现场签到人员读取；getBookingPage 响应附带当前页相关 sessions，避免客户端全量读取场次。

超级管理员以独立 super_administrator 角色标识，同时保留 administrator 业务权限，兼容全部函数。当前仅 lsnu_admin 拥有该角色，数据库唯一索引保证项目只有一个超管。provisionAccount 不接受 super_administrator；普通管理员不能停用、重置密码或重新关联超管账号，后端在实际写入前强制检查，前端按钮不是权限边界。

超管可 startImpersonation(accountId)，返回 {id,username,roles,student,expiresAt}，不返回目标 Token。代入请求携带 impersonationId，仍使用原超管 accessToken；服务端按目标身份处理，只读白名单、30分钟有效、每次重查权限。endImpersonation(id) 结束并追加审计。普通账号不可使用此能力，代入期间禁止写业务和身份操作。小程序工作台提供选择入口，各页显示退出横条。

## 管理分页与汇总

getStudentPage({page,pageSize,search?,college?}) 返回 {items,total,colleges}；getSessionPage({page,pageSize,search?,state?,date?}) 返回 {items,total}；getResultBatchPage({page,pageSize,search?,published?}) 返回 {items,total,page,pageSize}。page 从1开始，pageSize最大100。批次摘要包含 recordCount，records为空，不能将它当作完整报告；详情使用 getResultBatch(id)。getOverview 返回服务端日期、今日占用/签到/待签到、待发布批次数、近期五场与学院聚合。旧全量接口保留兼容，新增页面优先使用分页与汇总。

Web 预约查询使用 getBookingPage({page,pageSize,sessionId?,search?,attendance?,itemCode?})，attendance 为 all/pending/signed，itemCode 省略或 all 表示全部项目、whole 表示未记录项目的旧整场预约、其余为体测项目编码；返回 {items,total,page,pageSize}，记录包含可选 itemCode/itemName（旧整场不返回）。搜索和筛选在数据库分页前完成，学生信息批量装配。页面每页20条；导出使用同一筛选条件按每批100条获取完整名单，不把当前页误作全部结果。signed 保留原页面对已签到及兼容结束状态的分类口径。学院账号需 students.view，服务端固定按本院学生范围查询和导出，拒绝跨学院范围参数，并记录 college_bookings_read 审计。

## 预约

requestId 绑定账号、动作、规范化输入。相同请求重放原结果；不同输入拒绝。客户端网络失败或内部未知结果先查询，再使用原 requestId 重试。幂等结果可能是旧快照，展示二维码前以最新预约状态为准。保留期默认七天，超过清理窗口不承诺重放。

READ COMMITTED 同连接事务；幂等键锁→学生→场次排序→预约。名额统计 status<>cancelled；同轮次 reserved/checked_in 唯一。取消截止包含边界即拒绝，签到窗口为[start,end)。cancelUntil 独立于 bookingDeadline，默认兼容旧表单且不晚于开始。

新签到还要求所属场次 state=open；暂停或关闭返回 SESSION_UNAVAILABLE，手动、扫码及直接接口调用均由后端检查。已经完成的重复签到返回原结果，不新增签到写入。小程序确认页按 cancelUntil 显示取消截止，签到及取消截止统一显示上海时间。改约页按 bookingId 选原预约，候选仅限同轮次，后端仍拒绝跨轮次改约。

## 管理写入

saveSession(input,id?,version?)；修改已有场次需 version。已有任何预约历史时不能改变日期、时段、地点，容量不能低于占用。createRound({name,academicYear}) / getRounds；多轮次创建必须明确 roundId。

账号预录先创建禁用记录，外部成功后仅允许版本仍为初始值的记录激活；管理员停用会递增版本并阻止预录重试自动激活。远端失败后允许同 UID 重试，不重置已有密码。

linkAccount({accountId,uid,version}) 必须携带页面读取的账号版本；远端身份查询后，在账号行锁内再次检查版本。冲突返回 VERSION_CONFLICT。关联只更新平台身份并递增版本，保留 disabled，不隐式启用；启用单独调用 setAccountDisabled(id,false,currentVersion)。旧 Web 缓存缺少 version 时会被拒绝，发布后需刷新页面。

成绩 previewImport 持久化预览；confirmImport 按预览 token 同事务确认且可重放。setPublished(id,published,version) 只允许完整成绩发布；reviseReport({reportId,batchVersion,reason,items}) 要求未发布，写前后快照并递增批次版本。

测量值在评分前必须能精确表示为最多三位小数，与 numeric(12,3) 一致；导入预览、导入确认及修订共用校验，不先评分再依赖数据库舍入。确认时也会拒绝旧预览的超精度值并整体回滚；已确认历史数据不自动改写。成绩 CSV 按项目 ID 映射到固定列，缺项留空，力量/耐力按性别选择 pullup/situp 和 run1000/run800。

## 数据安全

业务位于 fitness schema，平台 auth schema 不直接修改。客户端角色没有业务表权限。预约凭证和幂等响应加密，密钥仅服务端保存。当前方案 B 使用标准规格 PostgreSQL，保留 pg.Pool 私网 TLS 同连接事务，不使用共享实例 RPC 改造。详见运行文档。
