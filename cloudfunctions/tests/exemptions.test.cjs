const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const {PGlite} = require('@electric-sql/pglite')
const {createBackend} = require('../dist/.build/cloudfunctions/backend')
const {createExemptions} = require('../dist/.build/cloudfunctions/backend/exemptions')
const {evaluateReport} = require('../dist/.build/miniprogram/domain/scoring')
const {csvHeaders} = require('../dist/.build/miniprogram/admin/services/csv')

// Never reads DATABASE_URL: every test owns a disposable, in-memory PostgreSQL database.
async function fixture(t) {
  const db = new PGlite()
  t.after(() => db.close())
  const migrations = path.resolve(__dirname, '../../database/migrations')
  for (const name of fs.readdirSync(migrations).filter(n => /^\d+_.+\.sql$/.test(n)).sort())
    await db.exec(fs.readFileSync(path.join(migrations, name), 'utf8'))
  let queue = Promise.resolve()
  const pool = {async connect() {
    const before = queue
    let release
    queue = new Promise(resolve => {release = resolve})
    await before
    return {async query(sql, values) {
      const result = await db.query(sql, values)
      return {rows: result.rows, rowCount: result.affectedRows ?? result.rows.length}
    }, release}
  }}
  const backend = createBackend(pool, {scope:'test-school', credentialKey:'ab'.repeat(32)}, {
    // Only the external platform verifier is substituted; database identity/role resolution is real.
    async verify(token) {return {uid:token}},
  })
  const raw = createExemptions(pool)
  async function account(role, studentId) {
    const id=randomUUID(), uid=randomUUID()
    await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,cloudbase_uid) VALUES($1,'cloudbase','test-school',$2,$2)",[id,uid])
    if(role) await db.query('INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,$2)',[id,role])
    if(studentId) await db.query("INSERT INTO fitness.student_bindings(id,account_id,student_id,verification_method) VALUES($1,$2,$3,'school')",[randomUUID(),id,studentId])
    if(role==='college_administrator')await db.query("INSERT INTO fitness.college_access(account_id,college,permissions) VALUES($1,'体育学院','{}')",[id])
    return {token:uid, actor:{accountId:id,studentId,roles:role?[role]:[],...(role==='college_administrator'?{access:{level:'college',college:'体育学院',permissions:[]}}:{})}}
  }
  const studentId=randomUUID(), roundId=randomUUID()
  await db.query("INSERT INTO fitness.students(id,student_no,name,college,class_name,sex,college_year) VALUES($1,'20260001','测试学生','体育学院','一班','male',3)",[studentId])
  const year=Number((await db.query("SELECT extract(year FROM (clock_timestamp() AT TIME ZONE 'Asia/Shanghai') - interval '8 months')::int AS year")).rows[0].year)
  const day=(await db.query("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date::text AS day")).rows[0].day
  await db.query("INSERT INTO fitness.test_rounds(id,name,academic_year_start,sequence) VALUES($1,'本学年体测',$2,1)",[roundId,year])
  const student=await account(null,studentId), admin=await account('administrator'), staff=await account('checkin_staff'),reviewer=await account('college_administrator')
  const api=(who,group,action,args=[])=>backend.dispatch(group,{action,args,accessToken:who.token})
  const submit=()=>raw.dispatch(student.actor,'submitExemption',[{roundId,reasonCode:'injury',reasonText:'诊断证明齐全',attachments:[{fileId:`cloud://test-env/exempt/${studentId}/proof.pdf`,fileName:'诊断.pdf',mime:'application/pdf',sizeBytes:1234}]}])
  const forward=application=>raw.dispatch(reviewer.actor,'reviewExemption',[{id:application.id,version:application.version,approve:true,reason:'材料符合要求'}])
  const approve=async application=>{
    const pending=await forward(application)
    return raw.dispatch({...admin.actor,access:{level:'school'}},'reviewExemption',
      [{id:pending.id,version:pending.version,approve:true,reason:'复审材料符合要求'}])
  }
  const meta={name:'正常成绩',academicYear:year+'—'+(year+1),date:day,roundId}
  const csv=csvHeaders.join(',')+'\n20260001,测试学生,男,3,175,65,4000,7.5,15,230,10,240'
  async function preview() {return ok(await api(admin,'admin','previewImport',[csv,meta]))}
  return {db,pool,raw,api,student,admin,staff,reviewer,studentId,roundId,submit,forward,approve,meta,csv,preview,account}
}
function ok(result) {assert.equal(result.success,true,JSON.stringify(result));return result.data}
function error(result,code) {assert.equal(result.success,false,JSON.stringify(result));assert.equal(result.error.code,code)}

test('student and teacher exemption reads use existing deployed function groups',async t=>{
  const f=await fixture(t)
  assert.equal(ok(await f.api(f.student,'appointment','getExemptRounds')).length,1)
  assert.equal(ok(await f.api(f.reviewer,'admin','getExemptionPage',[{page:1,pageSize:20}])).total,0)
  error(await f.api(f.student,'admin','getExemptionPage',[{page:1,pageSize:20}]),'FORBIDDEN')
  error(await f.api(f.staff,'admin','getExemptionPage',[{page:1,pageSize:20}]),'FORBIDDEN')
})

test('approved report retains exemption recognition through student API and shared evaluator',async t=>{
  const f=await fixture(t)
  await f.approve(await f.submit())
  const reports=ok(await f.api(f.student,'fitness','getReports'))
  assert.equal(reports.length,1)
  assert.equal(reports[0].source,'exempt')
  assert.equal(reports[0].scoringVersion,'exempt-60')
  assert.equal(reports[0].items.length,8)
  assert.ok(reports[0].items.every(item=>item.status==='exempt' && item.score===null && item.value===null))
  const a=evaluateReport(reports[0])
  assert.equal(a.totalScore,60)
  assert.equal(a.standardScore,60)
  assert.equal(a.bonusScore,0)
  assert.equal(a.grade,'及格')
  assert.equal(a.complete,true)
  assert.equal(a.pendingSummary,'')
  assert.equal(a.recognitionText,'整次免测，按 60 分认定')
  assert.equal(a.rows.find(row=>row.id==='bmi').grade,'免测')
})

test('partial exemptions without approved report source never receive an automatic 60',()=>{
  const items=['height','weight','vital','sprint','reach','jump','pullup','run1000'].map(id=>({id,status:'exempt',value:null,score:null,unit:'cm'}))
  const a=evaluateReport({sex:'male',collegeYear:3,items})
  assert.equal(a.totalScore,null)
  assert.equal(a.complete,false)
})

test('normal import stores selected round and blocks later exemption submission',async t=>{
  const f=await fixture(t), preview=await f.preview()
  assert.equal(preview.invalid,0)
  const batch=ok(await f.api(f.admin,'admin','confirmImport',[preview.token]))
  const stored=(await f.db.query('SELECT round_id FROM fitness.result_batches WHERE id=$1',[batch.id])).rows[0]
  assert.equal(stored.round_id,f.roundId)
  await assert.rejects(f.submit(),{code:'EXEMPT_HAS_REPORT'})
})

test('normal import between submission and review blocks approval atomically',async t=>{
  const f=await fixture(t), application=await f.submit(), preview=await f.preview()
  ok(await f.api(f.admin,'admin','confirmImport',[preview.token]))
  await assert.rejects(f.approve(application),{code:'EXEMPT_HAS_REPORT'})
  assert.equal((await f.db.query('SELECT status FROM fitness.exempt_applications WHERE id=$1',[application.id])).rows[0].status,'pending_school')
  assert.equal((await f.db.query("SELECT count(*)::int AS n FROM fitness.fitness_reports WHERE source='exempt'")).rows[0].n,0)
})

test('approval after import preview prevents committing conflicting normal results',async t=>{
  const f=await fixture(t), preview=await f.preview()
  await f.approve(await f.submit())
  error(await f.api(f.admin,'admin','confirmImport',[preview.token]),'EXEMPT_REPORT_EXISTS')
  assert.equal((await f.db.query("SELECT count(*)::int AS n FROM fitness.fitness_reports WHERE source='import'")).rows[0].n,0)
})

test('imports require a round belonging to their academic year',async t=>{
  const f=await fixture(t)
  error(await f.api(f.admin,'admin','previewImport',[f.csv,{...f.meta,roundId:undefined}]),'INVALID_ARGUMENT')
  error(await f.api(f.admin,'admin','previewImport',[f.csv,{...f.meta,academicYear:'2020—2021'}]),'INVALID_ARGUMENT')
})

test('approved exemption cancels reservations and prevents occupying the same round again',async t=>{
  const f=await fixture(t), slotId=randomUUID()
  await f.db.query("INSERT INTO fitness.sessions(id,round_id,title,location,start_at,end_at,booking_deadline,cancel_until,capacity,state) VALUES($1,$2,'体测','体育馆',clock_timestamp()+interval '2 days',clock_timestamp()+interval '2 days 2 hours',clock_timestamp()+interval '1 day',clock_timestamp()+interval '1 day',10,'open')",[slotId,f.roundId])
  const booking=ok(await f.api(f.student,'appointment','createBooking',[{slotId,requestId:randomUUID()}]))
  const pending=await f.forward(await f.submit())
  assert.equal(pending.status,'pending_school')
  assert.equal((await f.db.query('SELECT status FROM fitness.bookings WHERE id=$1',[booking.id])).rows[0].status,'reserved')
  assert.equal(ok(await f.api(f.student,'fitness','getReports')).length,0)
  ok(await f.api(f.admin,'admin','reviewExemption',[{id:pending.id,version:pending.version,approve:true,reason:'复审通过'}]))
  assert.equal((await f.db.query('SELECT status FROM fitness.bookings WHERE id=$1',[booking.id])).rows[0].status,'cancelled')
  error(await f.api(f.student,'appointment','createBooking',[{slotId,requestId:randomUUID()}]),'EXEMPT_STATE_CONFLICT')
  assert.equal(Number((await f.db.query('SELECT remaining FROM fitness.session_attendance WHERE session_id=$1',[slotId])).rows[0].remaining),10)
  const events=(await f.db.query("SELECT action,details FROM fitness.booking_events WHERE booking_id=$1 ORDER BY occurred_at",[booking.id])).rows
  assert.deepEqual(events.map(event=>event.action),['create','cancel'])
  assert.equal(events[1].details.reason,'approved_exemption')
})

test('exemption report can be unpublished and republished without losing recognition',async t=>{
  const f=await fixture(t)
  await f.approve(await f.submit())
  const batch=(await f.db.query("SELECT id,version FROM fitness.result_batches WHERE kind='exempt'")).rows[0]
  const hidden=ok(await f.api(f.admin,'admin','setPublished',[batch.id,false,batch.version]))
  const visible=ok(await f.api(f.admin,'admin','setPublished',[batch.id,true,hidden.version]))
  assert.equal(visible.published,true)
  assert.equal(evaluateReport(visible.records[0].report).totalScore,60)
})

test('second approval reuses and republishes the shared batch with a new version',async t=>{
  const f=await fixture(t)
  await f.approve(await f.submit())
  const first=(await f.db.query("SELECT id,version FROM fitness.result_batches WHERE kind='exempt'")).rows[0]
  const hidden=ok(await f.api(f.admin,'admin','setPublished',[first.id,false,first.version]))
  const studentId=randomUUID()
  await f.db.query("INSERT INTO fitness.students(id,student_no,name,college,class_name,sex,college_year) VALUES($1,'20260002','另一学生','体育学院','一班','female',2)",[studentId])
  const student=await f.account(null,studentId)
  const application=await f.raw.dispatch(student.actor,'submitExemption',[{roundId:f.roundId,reasonCode:'injury',reasonText:'诊断证明齐全',attachments:[{fileId:`cloud://test-env/exempt/${studentId}/proof.pdf`,fileName:'诊断.pdf',mime:'application/pdf',sizeBytes:1000}]}])
  await f.approve(application)
  const batches=(await f.db.query("SELECT id,published,version FROM fitness.result_batches WHERE kind='exempt'")).rows
  assert.equal(batches.length,1)
  assert.equal(batches[0].id,first.id)
  assert.equal(batches[0].published,true)
  assert.ok(batches[0].version>hidden.version)
  assert.equal(ok(await f.api(student,'fitness','getReports')).length,1)
  const items=(await f.db.query("SELECT item_code FROM fitness.report_items WHERE report_id IN (SELECT id FROM fitness.fitness_reports WHERE student_id=$1)",[studentId])).rows.map(row=>row.item_code)
  assert.ok(items.includes('situp') && items.includes('run800'))
})

test('withdrawal and rejection allow resubmission while ownership and versions remain enforced',async t=>{
  const f=await fixture(t), application=await f.submit()
  await assert.rejects(f.submit(),{code:'EXEMPT_DUPLICATE'})
  await assert.rejects(f.raw.dispatch({...f.student.actor,studentId:randomUUID()},'withdrawExemption',[{id:application.id,version:1}]),{code:'FORBIDDEN'})
  ok(await f.api(f.student,'appointment','withdrawExemption',[{id:application.id,version:1}]))
  const replacement=ok(await f.api(f.student,'appointment','submitExemption',[{roundId:f.roundId,reasonCode:'other',reasonText:'重新提交证明',attachments:[{fileId:`cloud://test-env/exempt/${f.studentId}/new.pdf`,fileName:'新证明.pdf',mime:'application/pdf',sizeBytes:1000}]}]))
  error(await f.api(f.staff,'admin','reviewExemption',[{id:replacement.id,version:1,approve:true,reason:'同意'}]),'FORBIDDEN')
  error(await f.api(f.reviewer,'admin','reviewExemption',[{id:replacement.id,version:2,approve:true,reason:'同意'}]),'VERSION_CONFLICT')
  ok(await f.api(f.reviewer,'admin','reviewExemption',[{id:replacement.id,version:1,approve:false,reason:'材料不齐'}]))
  const retry=await f.submit()
  assert.equal(retry.status,'pending')
  assert.equal(ok(await f.api(f.student,'appointment','getMyExemptions')).length,3)
})

test('year and attachment validation reject ineligible and foreign-material applications',async t=>{
  const f=await fixture(t)
  const input={roundId:f.roundId,reasonCode:'injury',reasonText:'诊断证明齐全',attachments:[{fileId:`cloud://test-env/exempt/${f.studentId}/proof.pdf`,fileName:'诊断.pdf',mime:'application/pdf',sizeBytes:1000}]}
  for(const attachments of [[],[{...input.attachments[0],fileId:`cloud://test-env/exempt/${randomUUID()}/proof.pdf`}],[{...input.attachments[0],mime:'text/html'}],[{...input.attachments[0],sizeBytes:10485761}]])
    error(await f.api(f.student,'appointment','submitExemption',[{...input,attachments}]),'INVALID_ARGUMENT')
  await f.db.query('UPDATE fitness.students SET college_year=4 WHERE id=$1',[f.studentId])
  assert.deepEqual(ok(await f.api(f.student,'appointment','getExemptRounds')),[])
  error(await f.api(f.student,'appointment','submitExemption',[input]),'EXEMPT_ROUND_NOT_ALLOWED')
  await f.db.query('UPDATE fitness.students SET college_year=1 WHERE id=$1',[f.studentId])
  await f.db.query('UPDATE fitness.test_rounds SET sequence=2 WHERE id=$1',[f.roundId])
  error(await f.api(f.student,'appointment','submitExemption',[input]),'EXEMPT_ROUND_NOT_ALLOWED')
})

test('学校只能复审学院送审的申请，学院查询和审核保持本院范围',async t=>{
 const f=await fixture(t),application=await f.submit(),q={page:1,pageSize:1,status:'all'}
 const before=ok(await f.api(f.admin,'admin','getExemptionPage',[q]))
 assert.equal(before.total,0);assert.equal(before.pendingTotal,0)
 error(await f.api(f.admin,'admin','getExemptionDetail',[application.id]),'NOT_FOUND')
 error(await f.api(f.admin,'admin','reviewExemption',[{id:application.id,version:1,approve:true,reason:'学校审核'}]),'NOT_FOUND')
 const other=await f.account('college_administrator')
 await f.db.query("UPDATE fitness.college_access SET college='另一学院' WHERE account_id=$1",[other.actor.accountId])
 const page=ok(await f.api(other,'admin','getExemptionPage',[q]));assert.equal(page.total,0);assert.equal(page.pendingTotal,0)
 error(await f.api(other,'admin','getExemptionDetail',[application.id]),'NOT_FOUND')
 error(await f.api(other,'admin','reviewExemption',[{id:application.id,version:1,approve:true,reason:'跨院审核'}]),'NOT_FOUND')
 assert.equal(ok(await f.api(f.reviewer,'admin','getExemptionPage',[q])).pendingTotal,1)
 const pending=await f.forward(application)
 assert.equal(pending.status,'pending_school')
 assert.equal(ok(await f.api(f.admin,'admin','getExemptionPage',[q])).pendingTotal,1)
 assert.equal(ok(await f.api(f.reviewer,'admin','getExemptionPage',[q])).pendingTotal,0)
 assert.equal(ok(await f.api(f.admin,'admin','getExemptionDetail',[application.id])).collegeReviewReason,'材料符合要求')
 error(await f.api(f.reviewer,'admin','reviewExemption',[{id:application.id,version:pending.version,approve:true,reason:'再次审核'}]),'EXEMPT_STATE_CONFLICT')
 error(await f.api(f.admin,'admin','reviewExemption',[{id:application.id,version:application.version,approve:true,reason:'过期版本'}]),'VERSION_CONFLICT')
 await assert.rejects(f.submit(),{code:'EXEMPT_DUPLICATE'})
})

test('学校驳回后可修改并保留本人材料，在审核期限内重新提交学院初审',async t=>{
 const f=await fixture(t),pending=await f.forward(await f.submit())
 await f.db.query(`UPDATE fitness.test_rounds SET exempt_open_at=clock_timestamp()-interval '2 days',
   exempt_close_at=clock_timestamp()-interval '1 hour', exempt_review_until=clock_timestamp()+interval '1 day' WHERE id=$1`,[f.roundId])
 const rejected=ok(await f.api(f.admin,'admin','reviewExemption',[{id:pending.id,version:pending.version,approve:false,reason:'请补充诊断说明'}]))
 assert.equal(rejected.status,'rejected')
 assert.equal(ok(await f.api(f.student,'appointment','getMyExemptions'))[0].reviewReason,'请补充诊断说明')
 const notices=ok(await f.api(f.student,'auth','getMessagePage',[{page:1,pageSize:20}]))
 assert.ok(notices.items.some(item=>item.body.includes('被学校驳回')&&item.body.includes('请补充诊断说明')))
 const retry={roundId:f.roundId,reasonCode:'injury',reasonText:'更新诊断说明',attachments:[],previousApplicationId:rejected.id}
 error(await f.api(f.student,'appointment','submitExemption',[{...retry,retainedAttachmentIds:[randomUUID()]}]),'INVALID_ARGUMENT')
 const revised=ok(await f.api(f.student,'appointment','submitExemption',[{...retry,retainedAttachmentIds:[rejected.attachments[0].id]}]))
 assert.equal(revised.status,'pending')
 assert.equal(revised.reasonText,'更新诊断说明')
 assert.equal(revised.attachments[0].fileName,rejected.attachments[0].fileName)
 assert.notEqual(revised.id,rejected.id)
 assert.equal(ok(await f.api(f.admin,'admin','getExemptionPage',[{page:1,pageSize:20}])).pendingTotal,0)
 assert.equal(ok(await f.api(f.student,'fitness','getReports')).length,0)
 await f.approve(revised)
 assert.equal(ok(await f.api(f.student,'fitness','getReports')).length,1)
})
