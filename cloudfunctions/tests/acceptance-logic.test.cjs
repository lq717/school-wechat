const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto')
const {PGlite}=require('@electric-sql/pglite'),{createBackend}=require('../dist/.build/cloudfunctions/backend'),{createAuthProvider}=require('./support/auth-provider.cjs')
const {archiveBatch}=require('../dist/.build/cloudfunctions/backend/archives')
const {transaction}=require('../dist/.build/cloudfunctions/backend/sql')
const password='System-events-test-123!'
function ok(r){assert.equal(r.success,true,JSON.stringify(r));return r.data}
function denied(r,code='FORBIDDEN'){assert.equal(r.success,false,JSON.stringify(r));assert.equal(r.error.code,code)}
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE fitness_runtime;')
 const dir=path.resolve(__dirname,'../../database/migrations');for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await db.exec(fs.readFileSync(path.join(dir,f),'utf8'))
 let queue=Promise.resolve();const queries=[]
 const pool={async connect(){const before=queue;let release;queue=new Promise(r=>release=r);await before;return {query:async(sql,args)=>{queries.push(sql);const r=await db.query(sql,args);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length}},release}}}
 const provider=createAuthProvider(),backend=createBackend(pool,{scope:'events-test',credentialKey:'ab'.repeat(32)},provider),people=[]
 for(let n=0;n<6;n++){const id=randomUUID();people.push(id);await db.query("INSERT INTO fitness.students(id,student_no,name,sex,college_year,college,class_name,major) VALUES($1,$2,$3,'male',1,$4,'一班','测试专业')",[id,'202600'+n,'学生'+n,n===5?'乙学院':'甲学院'])}
 await db.query("INSERT INTO fitness.colleges(id,name) VALUES($1,'甲学院'),($2,'乙学院') ON CONFLICT(name) DO NOTHING",[randomUUID(),randomUUID()])
 const api=(token,group,action,args=[])=>backend.dispatch(group,{action,args,accessToken:token})
 const account=async(name,role,person,college)=>{const id=randomUUID();await provider.ensureUser({uid:id,username:name,password});await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,cloudbase_uid) VALUES($1,'cloudbase','events-test',$2,$3)",[id,name,id]);if(role)await db.query('INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,$2)',[id,role]);if(person)await db.query("INSERT INTO fitness.student_bindings(id,account_id,student_id,verification_method) VALUES($1,$2,$3,'roster_provisioned')",[randomUUID(),id,person]);if(college)await db.query("INSERT INTO fitness.college_access(account_id,college,permissions) VALUES($1,$2,ARRAY['students.view','reports.view','reports.export'])",[id,college]);return {id,token:ok(await api(undefined,'auth','login',[name,password])).accessToken}}
 const system=await account('event-system','super_administrator'),school=await account('event-school','administrator'),a=await account('event-college-a','college_administrator',null,'甲学院'),b=await account('event-college-b','college_administrator',null,'乙学院'),student=await account('event-student',null,people[0]),other=await account('event-other',null,people[5])
 const round=randomUUID();await db.query("INSERT INTO fitness.test_rounds(id,name,academic_year_start) VALUES($1,'系统测试轮次',2026)",[round])
 const batch=async(day,published=true)=>{const id=randomUUID();await db.query("INSERT INTO fitness.result_batches(id,name,academic_year_start,test_date,published,published_at,published_by,created_by) VALUES($1,'测试体测批次',2026,$2,$3,$4,$5,$6)",[id,day,published,published?new Date():null,published?school.id:null,school.id]);return id}
 const report=async(batchId,person,score=70,source='import')=>{const id=randomUUID(),n=people.indexOf(person);await db.query("INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,sex_snapshot,college_year_snapshot,total_score,standard_score,bonus_score,grade,scoring_version,source) VALUES($1,$2,$3,$4,$5,'male',1,$6,$6,0,$7,'college-2014-v1',$8)",[id,batchId,person,'202600'+n,'学生'+n,score,score===null?null:score<60?'不及格':'及格',source]);await db.query("INSERT INTO fitness.report_items(report_id,item_code,unit,status,measured_value,score) VALUES($1,'sprint','s','measured',8,70)",[id]);return id}
 return {db,pool,queries,backend,api,system,school,a,b,student,other,people,round,batch,report}
}


test('验收L02：学生转院不向学院开放反馈；学校仍统一受理',async t=>{
 const f=await fixture(t),feedback=ok(await f.api(f.student.token,'auth','submitFeedback',[{requestId:'transfer-1',category:'results',description:'请核对我的体测成绩与原始测量信息。'}]))
 await f.db.query("UPDATE fitness.students SET college='乙学院' WHERE id=$1",[f.people[0]])
 denied(await f.api(f.a.token,'auth','getFeedbackDetail',[feedback.id]))
 denied(await f.api(f.b.token,'auth','getFeedbackPage',[{page:1,pageSize:20}]))
 assert.equal(ok(await f.api(f.school.token,'auth','getFeedbackPage',[{page:1,pageSize:20}])).total,1)
 ok(await f.api(f.school.token,'auth','handleFeedback',[{id:feedback.id,version:feedback.version,status:'resolved',reply:'已核对，将按学校统一流程处理。'}]))
})

test('验收L01：单项、学年统计与SQL分页使用真实成绩，学校入口不再加载样例',async t=>{
 const f=await fixture(t),batch=await f.batch('2026-11-01');await f.report(batch,f.people[0],50);await f.report(batch,f.people[5],70)
 await f.db.query('UPDATE fitness.report_items SET score=95')
 const q={page:1,pageSize:1,group:'college'}
 const overall=ok(await f.api(f.school.token,'admin','getStatistics',[q]));assert.equal(overall.summary.passed,1);assert.equal(overall.groupTotal,2);assert.equal(overall.groups.length,1)
 const single=ok(await f.api(f.school.token,'admin','getStatistics',[{...q,itemCode:'sprint'}]));assert.equal(single.summary.excellent,2)
 assert.equal(ok(await f.api(f.a.token,'admin','getStatistics',[{...q,itemCode:'sprint'}])).summary.count,1)
 assert.equal(ok(await f.api(f.school.token,'admin','getStatistics',[{group:'year'}])).groups[0].name,'2026—2027')
 const entry=fs.readFileSync(path.resolve(__dirname,'../../admin-web/src/workspace/pages.ts'),'utf8');assert(!entry.includes('ReportsWorkspace.prototype'))
 denied(await f.api(f.a.token,'admin','getStatistics',[{...q,college:'乙学院'}]))
})

test('验收L03：超时自动取消并释放名额，同轮重新预约只记一次超时事件',async t=>{
 const f=await fixture(t),old=randomUUID(),next=randomUUID(),booking=randomUUID()
 await f.db.query("INSERT INTO fitness.sessions(id,round_id,title,location,start_at,end_at,booking_deadline,cancel_until,capacity,state) VALUES($1,$3,'已结束场次','体育馆',clock_timestamp()-interval '3 hours',clock_timestamp()-interval '2 hours',clock_timestamp()-interval '4 hours',clock_timestamp()-interval '4 hours',10,'open'),($2,$3,'后续场次','体育馆',clock_timestamp()+interval '3 hours',clock_timestamp()+interval '4 hours',clock_timestamp()+interval '2 hours',clock_timestamp()+interval '2 hours',10,'open')",[old,next,f.round])
 await f.db.query("INSERT INTO fitness.bookings(id,student_id,round_id,session_id,status,credential_hash) VALUES($1,$2,$3,$4,'reserved',repeat('a',64))",[booking,f.people[0],f.round,old])
 const args=[{slotId:next,requestId:'late-rebook-1'}]
 const result=ok(await f.api(f.student.token,'appointment','createBooking',args));assert.equal(result.slotId,next)
 assert.deepEqual((await f.db.query('SELECT status,cancel_reason FROM fitness.bookings WHERE id=$1',[booking])).rows[0],{status:'cancelled',cancel_reason:'timeout'})
 assert.equal(Number((await f.db.query('SELECT occupied_count FROM fitness.session_attendance WHERE session_id=$1',[old])).rows[0].occupied_count),0)
 assert.equal(ok(await f.api(f.student.token,'appointment','createBooking',args)).id,result.id)
 assert.equal(Number((await f.db.query("SELECT count(*) AS n FROM fitness.booking_events WHERE booking_id=$1 AND action='timeout'",[booking])).rows[0].n),1)
 denied(await f.api(f.student.token,'appointment','createBooking',[{slotId:next,requestId:'late-rebook-2'}]),'DUPLICATE_BOOKING')
})

test('验收L04：学校设置时限、学生申请与学院审核均遵守服务端窗口',async t=>{
 const f=await fixture(t),now=Date.now(),iso=hours=>new Date(now+hours*3600000).toISOString()
 const set=async(o,c,r,version)=>f.api(f.school.token,'admin','setExemptWindow',[{id:f.round,version,opens:iso(o),closes:iso(c),reviewUntil:iso(r)}])
 ok(await set(1,2,3,1));denied(await set(1,2,3,1),'VERSION_CONFLICT')
 const rounds=ok(await f.api(f.student.token,'appointment','getExemptRounds'));assert.equal(rounds.find(r=>r.roundId===f.round).windowOpen,false)
 const input={roundId:f.round,reasonCode:'injury',reasonText:'因受伤申请本轮免测',attachments:[{fileId:'exempt/'+f.people[0]+'/proof.pdf',fileName:'proof.pdf',mime:'application/pdf',sizeBytes:100}]}
 denied(await f.api(f.student.token,'appointment','submitExemption',[input]),'EXEMPT_ROUND_NOT_ALLOWED')
 denied(await f.api(f.a.token,'admin','setExemptWindow',[{id:f.round,version:2,opens:iso(-1),closes:iso(1),reviewUntil:iso(2)}]))
 ok(await set(-1,1,2,2));const application=ok(await f.api(f.student.token,'appointment','submitExemption',[input]))
 ok(await set(-3,-2,-1,3))
 denied(await f.api(f.a.token,'admin','reviewExemption',[{id:application.id,version:application.version,approve:false,reason:'证明材料需要补充'}]),'EXEMPT_ROUND_NOT_ALLOWED')
 ok(await set(-3,-2,1,4));ok(await f.api(f.a.token,'admin','reviewExemption',[{id:application.id,version:application.version,approve:false,reason:'证明材料需要补充'}]))
})

test('验收L05：学院改名和学生转院不丢历史档案，旧学院失去访问，快照不改写',async t=>{
 const f=await fixture(t),batch=await f.batch('2026-11-01');await f.report(batch,f.people[0],70);await transaction(f.pool,c=>archiveBatch(c,batch,f.school.id))
 const college=(await f.db.query("SELECT * FROM fitness.colleges WHERE name='甲学院'")).rows[0]
 ok(await f.api(f.school.token,'admin','saveCollege',[{id:college.id,version:college.version,name:'甲新学院'}]))
 const q={page:1,pageSize:20},page=ok(await f.api(f.a.token,'admin','getArchivePage',[q]));assert.equal(page.total,1);assert.equal(page.items[0].college,'甲学院')
 await f.db.query("UPDATE fitness.students SET college='乙学院' WHERE id=$1",[f.people[0]])
 assert.equal(ok(await f.api(f.a.token,'admin','getArchivePage',[q])).total,0)
 assert.equal(ok(await f.api(f.b.token,'admin','getArchivePage',[q])).total,1)
 denied(await f.api(f.a.token,'admin','getArchiveDetail',[{id:page.items[0].id}]),'NOT_FOUND')
})

test('验收L06/L08：预警跟进分页留痕防覆盖，跨年级评分组不误报连续下降',async t=>{
 const f=await fixture(t)
 for(const [day,score]of [['2026-09-01',80],['2026-10-01',70],['2026-11-01',50]])await f.report(await f.batch(day),f.people[0],score)
 await f.db.query("UPDATE fitness.fitness_reports SET college_year_snapshot=3 WHERE total_score=50")
 await f.backend.runScheduled()
 const alerts=ok(await f.api(f.a.token,'admin','getHealthAlertPage',[{page:1,pageSize:20}]));assert.equal(alerts.total,1);assert.equal(alerts.items[0].kind,'failed')
 const id=alerts.items[0].id,query={id,page:1,pageSize:1}
 ok(await f.api(f.a.token,'admin','addAlertFollowup',[{id,previousId:null,status:'processing',note:'已联系学生并了解情况'}]))
 let history=ok(await f.api(f.a.token,'admin','getAlertFollowupPage',[query]));assert.equal(history.total,1)
 denied(await f.api(f.a.token,'admin','addAlertFollowup',[{id,previousId:null,status:'resolved',note:'旧页面尝试覆盖'}]),'VERSION_CONFLICT')
 ok(await f.api(f.a.token,'admin','addAlertFollowup',[{id,previousId:history.latestId,status:'resolved',note:'已安排针对性指导并完成跟进'}]))
 history=ok(await f.api(f.a.token,'admin','getAlertFollowupPage',[query]));assert.equal(history.total,2);assert.equal(history.items.length,1)
 denied(await f.api(f.b.token,'admin','getAlertFollowupPage',[query]),'NOT_FOUND')
 denied(await f.api(f.student.token,'admin','getAlertFollowupPage',[query]))
})

test('验收L07：周执行记录本人隔离、版本防覆盖、成绩撤回和旧计划拒绝写入',async t=>{
 const f=await fixture(t),batch=await f.batch('2026-11-01'),report=await f.report(batch,f.people[0],70),job=randomUUID()
 await f.db.query("INSERT INTO fitness.advice_jobs(id,report_id,report_version,config_version,published_at,due_at,status,advice,generated_at) SELECT $1,$2,1,1,published_at,clock_timestamp(),'ready',$3,clock_timestamp() FROM fitness.result_batches WHERE id=$4",[job,report,JSON.stringify({weeks:[{week:1},{week:2}]}),batch])
 const q={reportId:report,week:1};assert.equal(ok(await f.api(f.student.token,'fitness','getAdviceStatus',[report])).planId,job)
 ok(await f.api(f.student.token,'fitness','saveAdviceWeekLog',[{...q,planId:job,completed:true,note:'完成本周三次锻炼',version:0}]))
 let row=ok(await f.api(f.student.token,'fitness','getAdviceWeekLog',[q]));assert.equal(row.version,1);assert.equal(row.completed,true)
 denied(await f.api(f.student.token,'fitness','saveAdviceWeekLog',[{...q,planId:job,completed:false,note:'旧表单',version:0}]),'VERSION_CONFLICT')
 denied(await f.api(f.other.token,'fitness','getAdviceWeekLog',[q]),'NOT_FOUND')
 denied(await f.api(f.a.token,'fitness','getAdviceWeekLog',[q]))
 denied(await f.api(f.student.token,'fitness','saveAdviceWeekLog',[{...q,planId:randomUUID(),completed:true,note:'旧计划',version:1}]),'VERSION_CONFLICT')
 await f.db.query('UPDATE fitness.result_batches SET published=false,published_at=NULL,published_by=NULL WHERE id=$1',[batch])
 denied(await f.api(f.student.token,'fitness','getAdviceWeekLog',[q]),'NOT_FOUND')
})
