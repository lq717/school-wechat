// 免测功能全链路冒烟：直接驱动 backend/exemptions 的分发器（跳过 CloudBase 登录，专测业务规则）
// 用法：先设置数据库连接再执行，例如
//   $env:DATABASE_URL='postgres://user:pass@host:5432/fitness'; node scripts/_smoke_exempt.cjs
process.env.NODE_ENV = process.env.NODE_ENV || 'development'
process.env.PG_TENANT_TYPE = process.env.PG_TENANT_TYPE || 'DEDICATED'
if (!process.env.DATABASE_URL) {
  console.error('缺少 DATABASE_URL：请指向一个已执行迁移的数据库后再跑冒烟')
  process.exit(1)
}

const { randomUUID } = require('node:crypto')
const { createPoolFromEnv } = require('../dist/.build/cloudfunctions/backend/config')
const { createExemptions } = require('../dist/.build/cloudfunctions/backend/exemptions')

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? '   [' + detail + ']' : ''}`) }
  else { fail++; console.log(`  FAIL  ${name}${detail ? '   [' + detail + ']' : ''}`) }
}
const expectError = async (name, fn, code) => {
  try {
    await fn()
    check(name, false, '预期抛错 ' + code + '，实际成功')
  } catch (error) {
    check(name, error && error.code === code, (error && error.code) + ' · ' + (error && error.message))
  }
}

;(async () => {
  const pool = createPoolFromEnv()
  const api = createExemptions(pool)
  const db = await pool.connect()

  const id = {
    account: randomUUID(), admin: randomUUID(),
    student: randomUUID(), senior: randomUUID(),
    round1: randomUUID(), round2: randomUUID(), round3: randomUUID(),
    session: randomUUID(), booking: randomUUID(),
  }

  const cleanup = async () => {
    await db.query('DELETE FROM fitness.exempt_events')
    await db.query('DELETE FROM fitness.exempt_attachments')
    await db.query('DELETE FROM fitness.exempt_applications')
    await db.query("DELETE FROM fitness.report_items WHERE report_id IN (SELECT id FROM fitness.fitness_reports WHERE student_id = ANY($1::uuid[]))", [[id.student, id.senior]])
    await db.query('DELETE FROM fitness.fitness_reports WHERE student_id = ANY($1::uuid[])', [[id.student, id.senior]])
    await db.query("DELETE FROM fitness.result_batches WHERE name LIKE 'SMOKE%'")
    await db.query('DELETE FROM fitness.booking_events WHERE booking_id = $1', [id.booking]).catch(() => {})
    await db.query('DELETE FROM fitness.bookings WHERE student_id = ANY($1::uuid[])', [[id.student, id.senior]])
    await db.query("DELETE FROM fitness.sessions WHERE title LIKE 'SMOKE%'")
    await db.query("DELETE FROM fitness.test_rounds WHERE name LIKE 'SMOKE%'")
    await db.query("DELETE FROM fitness.students WHERE student_no LIKE 'SMOKE%'")
    await db.query('DELETE FROM fitness.admin_roles WHERE account_id = $1', [id.admin])
    await db.query("DELETE FROM fitness.accounts WHERE subject LIKE 'smoke-%'")
  }

  try {
    console.log('\n=== 0. 准备测试数据 ===')
    await cleanup()
    await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject) VALUES($1,'cloudbase','smoke',$2)", [id.account, 'smoke-student'])
    await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject) VALUES($1,'cloudbase','smoke',$2)", [id.admin, 'smoke-admin'])
    await db.query("INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,'administrator')", [id.admin])
    await db.query("INSERT INTO fitness.students(id,student_no,name,college,class_name,sex,college_year) VALUES($1,'SMOKE001','张测试','体育学院','体教2101','male',3)", [id.student])
    await db.query("INSERT INTO fitness.students(id,student_no,name,college,class_name,sex,college_year) VALUES($1,'SMOKE004','李毕业','体育学院','体教2001','female',4)", [id.senior])
    await db.query("INSERT INTO fitness.test_rounds(id,name,academic_year_start,sequence) VALUES($1,'SMOKE-2026 秋季体测',2026,1)", [id.round1])
    await db.query("INSERT INTO fitness.test_rounds(id,name,academic_year_start,sequence) VALUES($1,'SMOKE-2026 春季体测',2026,2)", [id.round2])
    await db.query("INSERT INTO fitness.test_rounds(id,name,academic_year_start,sequence) VALUES($1,'SMOKE-2026 补测批次',2026,2)", [id.round3])
    check('测试数据写入完成', true, '大三男生 + 大四学生 + 3 个轮次')

    const student = { accountId: id.account, studentId: id.student, roles: [] }
    const senior = { accountId: id.account, studentId: id.senior, roles: [] }
    const admin = { accountId: id.admin, roles: ['administrator'] }
    const fileId = 'cloud://smoke-env.smoke/exempt/' + id.student + '/' + randomUUID() + '.pdf'
    const attachment = { fileId, fileName: '诊断证明.pdf', mime: 'application/pdf', sizeBytes: 253952 }

    console.log('\n=== 1. 轮次可见性（年级推算） ===')
    const rounds = await api.dispatch(student, 'getExemptRounds', [])
    const smokeRounds = rounds.filter(item => item.roundName.startsWith('SMOKE-'))
    check('大三学生能看到本学年 3 个 SMOKE 轮次', smokeRounds.length === 3,
      'SMOKE ' + smokeRounds.length + ' 条；grade=' + (smokeRounds[0] && smokeRounds[0].grade))
    const seniorRounds = await api.dispatch(senior, 'getExemptRounds', [])
    check('大四学生无体测轮次（大四不体测）', seniorRounds.length === 0, '返回 ' + seniorRounds.length + ' 条')

    console.log('\n=== 2. 提交校验 ===')
    await expectError('无附件提交被拒', () => api.dispatch(student, 'submitExemption', [{
      roundId: id.round1, reasonCode: 'injury', reasonText: '膝关节受伤', attachments: [],
    }]), 'INVALID_ARGUMENT')
    await expectError('他人目录的 fileID 被拒', () => api.dispatch(student, 'submitExemption', [{
      roundId: id.round1, reasonCode: 'injury', reasonText: '膝关节受伤',
      attachments: [{ fileId: 'cloud://smoke-env.smoke/exempt/' + id.senior + '/x.pdf', fileName: 'x.pdf', mime: 'application/pdf', sizeBytes: 100 }],
    }]), 'INVALID_ARGUMENT')

    const submitted = await api.dispatch(student, 'submitExemption', [{
      roundId: id.round1, reasonCode: 'injury', reasonText: '膝关节半月板损伤，医生建议免修体测', attachments: [attachment],
    }])
    check('正常提交成功', submitted.status === 'pending', submitted.statusText + ' · 附件 ' + submitted.attachments.length)
    check('附件 fileID 不下发前端', submitted.attachments[0].fileId === undefined, JSON.stringify(Object.keys(submitted.attachments[0])))

    await expectError('同一轮次重复提交被拒', () => api.dispatch(student, 'submitExemption', [{
      roundId: id.round1, reasonCode: 'injury', reasonText: '重复提交', attachments: [attachment],
    }]), 'EXEMPT_DUPLICATE')

    console.log('\n=== 3. 撤回 ===')
    const withdrawn = await api.dispatch(student, 'withdrawExemption', [{ id: submitted.id, version: submitted.version }])
    check('待审状态可撤回', withdrawn.status === 'withdrawn', withdrawn.statusText)

    const resubmitted = await api.dispatch(student, 'submitExemption', [{
      roundId: id.round1, reasonCode: 'injury', reasonText: '撤回后重新提交', attachments: [attachment],
    }])
    check('驳回/撤回后可重新提交', resubmitted.status === 'pending', resubmitted.statusText)

    console.log('\n=== 4. 教师分页与权限 ===')
    const page = await api.dispatch(admin, 'getExemptionPage', [{ page: 1, pageSize: 20, status: 'pending' }])
    check('管理端看到待审 1 条', page.pendingTotal === 1 && page.total === 1, 'pendingTotal=' + page.pendingTotal)
    await expectError('学生无法调用审核分页', () => api.dispatch(student, 'getExemptionPage', [{ page: 1, pageSize: 20 }]), 'FORBIDDEN')

    console.log('\n=== 5. 审核通过 → 生成 60 分免测成绩 ===')
    const approved = await api.dispatch(admin, 'reviewExemption', [{
      id: resubmitted.id, approve: true, reason: '材料齐全，同意免测', version: resubmitted.version,
    }])
    check('审核通过', approved.status === 'approved', approved.statusText + ' · ' + approved.reviewReason)

    const report = (await db.query(
      "SELECT * FROM fitness.fitness_reports WHERE student_id=$1 AND source='exempt'", [id.student])).rows[0]
    check('生成 source=exempt 的成绩报告', !!report, report && ('total=' + report.total_score))
    check('总分 60 / 加分 0 / 等级及格', report && Number(report.total_score) === 60 && Number(report.bonus_score) === 0 && report.grade === '及格',
      report && (report.standard_score + '+' + report.bonus_score + '=' + report.total_score + ' ' + report.grade))
    check('scoring_version 标记为 exempt-60', report && report.scoring_version === 'exempt-60', report && report.scoring_version)

    const items = (await db.query('SELECT item_code,status,score,measured_value FROM fitness.report_items WHERE report_id=$1 ORDER BY item_code', [report.id])).rows
    check('写入 8 个测试项', items.length === 8, items.map(i => i.item_code).join(','))
    check('全部为 exempt 且单项分为空', items.every(i => i.status === 'exempt' && i.score === null && i.measured_value === null),
      items.map(i => i.status).join(','))

    const batch = (await db.query("SELECT * FROM fitness.result_batches WHERE round_id=$1 AND kind='exempt'", [id.round1])).rows[0]
    check('免测认定批次已建且已发布', !!batch && batch.published === true, batch && (batch.name + ' published=' + batch.published))

    const visible = await db.query(
      "SELECT f.id FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id WHERE f.student_id=$1 AND b.published", [id.student])
    check('学生成绩页可查到（published 批次）', visible.rowCount === 1, visible.rowCount + ' 条')

    const duplicateReview = await api.dispatch(admin, 'reviewExemption', [{
      id: resubmitted.id, approve: true, reason: '重复审核', version: approved.version,
    }]).then(() => null).catch(error => error)
    check('重复审核被拒', duplicateReview && ['EXEMPT_STATE_CONFLICT', 'VERSION_CONFLICT'].includes(duplicateReview.code),
      duplicateReview && duplicateReview.code)

    const afterApprove = await api.dispatch(student, 'getMyExemptions', [])
    const approvedRecord = afterApprove.find(item => item.status === 'approved')
    check('学生端可看到已通过记录（含撤回历史）', !!approvedRecord && afterApprove.length === 2,
      '共 ' + afterApprove.length + ' 条：' + afterApprove.map(item => item.status).join(','))

    console.log('\n=== 6. 已出成绩的轮次不可再申请 ===')
    const importedBatch = randomUUID()
    await db.query(
      "INSERT INTO fitness.result_batches(id,name,academic_year_start,test_date,published,published_at,published_by,created_by,round_id,kind) VALUES($1,'SMOKE-导入批次',2026,current_date,true,clock_timestamp(),$2,$2,$3,'import')",
      [importedBatch, id.admin, id.round2])
    await db.query(
      "INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,sex_snapshot,college_year_snapshot,scoring_version,standard_score,bonus_score,total_score,grade) VALUES($1,$2,$3,'SMOKE001','张测试','male',3,'college-2014',72,0,72,'及格')",
      [randomUUID(), importedBatch, id.student])
    await expectError('该轮次已有成绩时提交被拒', () => api.dispatch(student, 'submitExemption', [{
      roundId: id.round2, reasonCode: 'injury', reasonText: '已有成绩还想免测', attachments: [attachment],
    }]), 'EXEMPT_HAS_REPORT')

    console.log('\n=== 7. 提交后才导入成绩 → 审核时拦截 ===')
    const late = await api.dispatch(student, 'submitExemption', [{
      roundId: id.round3, reasonCode: 'physiological', reasonText: '提交时还没有成绩', attachments: [attachment],
    }])
    await db.query(
      "INSERT INTO fitness.result_batches(id,name,academic_year_start,test_date,published,published_at,published_by,created_by,round_id,kind) VALUES($1,'SMOKE-导入批次2',2026,current_date,true,clock_timestamp(),$2,$2,$3,'import')",
      [randomUUID(), id.admin, id.round3])
    await db.query(
      "INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,sex_snapshot,college_year_snapshot,scoring_version,standard_score,bonus_score,total_score,grade) SELECT $1,id,$2,'SMOKE001','张测试','male',3,'college-2014',80,0,80,'良好' FROM fitness.result_batches WHERE round_id=$3 AND kind='import'",
      [randomUUID(), id.student, id.round3])
    await expectError('审核时发现已导入成绩则拦截', () => api.dispatch(admin, 'reviewExemption', [{
      id: late.id, approve: true, reason: '材料齐全', version: late.version,
    }]), 'EXEMPT_HAS_REPORT')

    console.log('\n=== 8. 审核通过自动取消该轮预约（释放名额） ===')
    const round4 = randomUUID()
    await db.query("INSERT INTO fitness.test_rounds(id,name,academic_year_start,sequence) VALUES($1,'SMOKE-2026 预约释放测试',2026,2)", [round4])
    await db.query(
      "INSERT INTO fitness.sessions(id,round_id,title,location,start_at,end_at,booking_deadline,cancel_until,capacity,state) VALUES($1,$2,'SMOKE-场次','体育馆',clock_timestamp()+interval '2 days',clock_timestamp()+interval '2 days 2 hours',clock_timestamp()+interval '1 day',clock_timestamp()+interval '1 day',50,'open')",
      [id.session, round4])
    await db.query(
      "INSERT INTO fitness.bookings(id,student_id,round_id,session_id,status,credential_hash) VALUES($1,$2,$3,$4,'reserved',$5)",
      [id.booking, id.student, round4, id.session, require('node:crypto').createHash('sha256').update('smoke-credential').digest('hex')])
    const booked = await api.dispatch(student, 'submitExemption', [{
      roundId: round4, reasonCode: 'other', reasonText: '预约释放测试', attachments: [attachment],
    }])
    await api.dispatch(admin, 'reviewExemption', [{ id: booked.id, approve: true, reason: '同意', version: booked.version }])
    const afterBooking = (await db.query('SELECT status FROM fitness.bookings WHERE id=$1', [id.booking])).rows[0]
    check('该轮 reserved 预约被取消', afterBooking.status === 'cancelled', afterBooking.status)
  } finally {
    console.log('\n=== 清理测试数据 ===')
    await cleanup().catch(error => console.log('  清理告警：' + error.message))
    db.release()
    await pool.end()
    console.log('\n=========================================')
    console.log(`结果：PASS ${pass} · FAIL ${fail}`)
    console.log('=========================================')
    if (fail) process.exitCode = 1
  }
})().catch(error => { console.error('冒烟脚本异常：', error); process.exitCode = 1 })
