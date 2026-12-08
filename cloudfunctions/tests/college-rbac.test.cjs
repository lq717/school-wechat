const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto')
const {PGlite}=require('@electric-sql/pglite')
const {createBackend}=require('../dist/.build/cloudfunctions/backend')
const {createAuthProvider}=require('./support/auth-provider.cjs')
const password='Rbac-test-password-123!'
function ok(result){assert.equal(result.success,true,JSON.stringify(result));return result.data}
function denied(result,code='FORBIDDEN'){assert.equal(result.success,false,JSON.stringify(result));assert.equal(result.error.code,code)}
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close())
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE fitness_runtime;')
  const directory=path.resolve(__dirname,'../../database/migrations')
  for(const name of fs.readdirSync(directory).filter(f=>f.endsWith('.sql')).sort())await db.exec(fs.readFileSync(path.join(directory,name),'utf8'))
  let queue=Promise.resolve()
  const pool={async connect(){const previous=queue;let release;queue=new Promise(r=>release=r);await previous;return {query:async(sql,args)=>{const r=await db.query(sql,args);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length}},release}}}
  const provider=createAuthProvider(),backend=createBackend(pool,{scope:'rbac-test',credentialKey:'ab'.repeat(32)},provider)
  const schoolId=randomUUID()
  await provider.ensureUser({uid:schoolId,username:'school-admin',password})
  await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,cloudbase_uid) VALUES($1,'cloudbase','rbac-test','school-admin',$2)",[schoolId,schoolId])
  await db.query("INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,'administrator')",[schoolId])
  const students=[]
  for(let i=0;i<4;i++){
    const id=randomUUID();students.push(id)
    await db.query("INSERT INTO fitness.students(id,student_no,name,sex,college_year,college,class_name) VALUES($1,$2,$3,'male',1,$4,'一班')",[id,'202600'+i,'学生'+i,i<3?'甲学院':'乙学院'])
  }
  const api=(token,group,action,args=[])=>backend.dispatch(group,{action,args,accessToken:token})
  const school=ok(await api(undefined,'auth','login',['school-admin',password])).accessToken
  async function provision(username,extra){return ok(await api(school,'auth','provisionAccount',[{username,password,...extra}]))}
  const a=await provision('college-a',{role:'college_administrator',college:'甲学院',permissions:['students.view','reports.view']})
  const b=await provision('college-b',{role:'college_administrator',college:'乙学院',permissions:['students.view','reports.view','reports.export']})
  const tokenA=ok(await api(undefined,'auth','login',['college-a',password])).accessToken
  const tokenB=ok(await api(undefined,'auth','login',['college-b',password])).accessToken
  const batch=randomUUID(),hidden=randomUUID()
  for(const [id,published] of [[batch,true],[hidden,false]])await db.query('INSERT INTO fitness.result_batches(id,name,academic_year_start,test_date,published,published_at,published_by,created_by) VALUES($1,$2,2026,current_date,$3,$4,$5,$6)',[id,published?'公开批次':'未发布批次',published,published?new Date():null,published?schoolId:null,schoolId])
  for(const [i,id] of students.entries()){
    const rid=randomUUID()
    await db.query("INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,sex_snapshot,college_year_snapshot,scoring_version,standard_score,bonus_score,total_score,grade) VALUES($1,$2,$3,$4,$5,'male',1,'college-2014-v1',$6,0,$6,$7)",[rid,batch,id,'202600'+i,'学生'+i,i===0?50:70,i===0?'不及格':'及格'])
    await db.query("INSERT INTO fitness.report_items(report_id,item_code,unit,measured_value,status,score) VALUES($1,'sprint','s',8,'measured',70)",[rid])
  }
  await db.query("INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,scoring_version) VALUES($1,$2,$3,'2026000','学生0','college-2014-v1')",[randomUUID(),hidden,students[0]])
  const version=async id=>Number((await db.query('SELECT version FROM fitness.accounts WHERE id=$1',[id])).rows[0].version)
  const grant=async(id,extra)=>api(school,'auth','setAccountAccess',[{accountId:id,version:await version(id),role:'college_administrator',college:'甲学院',permissions:[],...extra}])
  const impersonate=(impersonationId,action,args)=>backend.dispatch('admin',{action,args,accessToken:school,impersonationId})
  return {db,api,school,schoolId,a,b,tokenA,tokenB,batch,students,version,grant,provision,impersonate}
}
test('学院数据范围覆盖分页、搜索、统计、单项与导出；校级和学生原有入口保留',async t=>{
  const f=await fixture(t),q={page:1,pageSize:2}
  const a=ok(await f.api(f.tokenA,'admin','getStudentPage',[q]))
  assert.equal(a.total,3);assert.equal(a.items.length,2);assert.deepEqual(a.colleges,['甲学院'])
  assert(a.items.every(r=>r.college==='甲学院'))
  assert.equal(ok(await f.api(f.tokenA,'admin','getStudentPage',[{...q,page:2}])).items.length,1)
  assert.equal(ok(await f.api(f.tokenA,'admin','getStudentPage',[{...q,search:'2026003'}])).total,0)
  denied(await f.api(f.tokenA,'admin','getStudentPage',[{...q,college:'乙学院'}]))
  const reports=ok(await f.api(f.tokenB,'admin','getCollegeReportPage',[q]))
  assert.equal(reports.total,1);assert.equal(reports.items[0].student.college,'乙学院');assert.equal(reports.items[0].report.items.length,1)
  assert.equal(ok(await f.api(f.tokenA,'admin','getCollegeReportPage',[q])).total,3,'未发布记录不可见')
  assert.deepEqual(ok(await f.api(f.tokenA,'admin','getCollegeOverview')),{college:'甲学院',students:3,reports:3,failed:1})
  denied(await f.api(f.tokenA,'admin','exportCollegeReportPage',[q]))
  const exported=ok(await f.api(f.tokenB,'admin','exportCollegeReportPage',[q]))
  assert.equal(exported.total,1);assert(exported.items.every(r=>r.student.college==='乙学院'))
  const school=ok(await f.api(f.school,'admin','getStudentPage',[q]));assert.equal(school.total,4);assert.equal(school.colleges.length,2)
  const accounts=ok(await f.api(f.school,'auth','getAccounts',[{page:1,pageSize:20}]))
  assert.equal(accounts.items.find(r=>r.id===f.a.id).access.college,'甲学院')
  const student=await f.provision('student-zero',{studentId:f.students[0]})
  const token=ok(await f.api(undefined,'auth','login',['student-zero',password])).accessToken
  assert.equal(ok(await f.api(token,'fitness','getReports')).length,1)
  denied(await f.api(token,'admin','getCollegeReportPage',[q]))
  assert(student.id)
  assert((await f.db.query("SELECT 1 FROM fitness.admin_events WHERE actor_id=$1 AND action='college_reports_export'",[f.b.id])).rows.length)
})
test('学院直接调用校级接口、签到接口、学生入口和授权接口均拒绝并记录越权',async t=>{
  const f=await fixture(t)
  const calls=[['admin','getOverview'],['admin','getStudents'],['admin','getResultBatch',[f.batch]],['admin','getResultBatchPage'],['admin','getResultBatches'],['admin','getReportRevisions',[randomUUID()]],['admin','importStudents',['']],['admin','updateStudents'],['admin','saveSession'],['admin','setPublished'],['admin','reviseReport'],['admin','previewImport'],['admin','confirmImport'],['admin','getSessionOptionPage'],['admin','getWorkbenchPage'],['checkin','getSessions'],['checkin','getBookingPage'],['auth','getAccounts'],['auth','setAccountAccess'],['auth','provisionAccount'],['auth','setAccountDisabled'],['auth','resetPassword'],['auth','linkAccount'],['auth','startImpersonation'],['fitness','getReports'],['appointment','getSlots']]
  for(const [group,action,args=[]] of calls)denied(await f.api(f.tokenA,group,action,args))
  assert.equal(Number((await f.db.query("SELECT count(*) AS n FROM fitness.admin_events WHERE actor_id=$1 AND action LIKE 'access_denied:%'",[f.a.id])).rows[0].n),calls.length)
  // 超管代入也必须使用目标学院的权限，不能继承超管的全校范围。
  await f.db.query("INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,'super_administrator')",[f.schoolId])
  const view=ok(await f.api(f.school,'auth','startImpersonation',[f.a.id]))
  // 使用现有派发实例发送代入信封。
  const invoke=(action,args=[])=>f.impersonate(view.id,action,args)
  assert.equal(ok(await invoke('getCollegeReportPage',[{page:1,pageSize:20}])).total,3)
  denied(await invoke('getResultBatch',[f.batch]))
  denied(await invoke('exportCollegeReportPage',[{page:1,pageSize:20}]))
})
test('撤销、换学院与停用立即作用于旧令牌，授权校验版本且缺失范围时关闭访问',async t=>{
  const f=await fixture(t),q={page:1,pageSize:20},oldVersion=await f.version(f.a.id)
  ok(await f.grant(f.a.id,{permissions:[]}))
  denied(await f.api(f.tokenA,'admin','getStudentPage',[q]));denied(await f.api(f.tokenA,'admin','getCollegeReportPage',[q]))
  assert.deepEqual(ok(await f.api(f.tokenA,'admin','getCollegeOverview')),{college:'甲学院',students:null,reports:null,failed:null})
  assert.deepEqual(ok(await f.api(f.tokenA,'auth','getSession')).access.permissions,[])
  denied(await f.api(f.school,'auth','setAccountAccess',[{accountId:f.a.id,version:oldVersion,role:'college_administrator',college:'乙学院',permissions:[]}]),'VERSION_CONFLICT')
  ok(await f.grant(f.a.id,{college:'乙学院',permissions:['reports.view','reports.export']}))
  assert.equal(ok(await f.api(f.tokenA,'admin','exportCollegeReportPage',[q])).total,1)
  assert.equal(ok(await f.api(f.tokenA,'auth','getSession')).access.college,'乙学院')
  denied(await f.grant(f.a.id,{permissions:['reports.export']}),'INVALID_ARGUMENT')
  denied(await f.grant(f.a.id,{college:'不存在的学院'}),'INVALID_ARGUMENT')
  denied(await f.grant(f.a.id,{permissions:['accounts.manage']}),'INVALID_ARGUMENT')
  denied(await f.grant(f.schoolId,{}),'CONFLICT')
  denied(await f.grant(f.a.id,{role:'super_administrator'}),'INVALID_ARGUMENT')
  await f.db.query('DELETE FROM fitness.college_access WHERE account_id=$1',[f.a.id])
  denied(await f.api(f.tokenA,'admin','getCollegeReportPage',[q]));denied(await f.api(f.tokenA,'admin','getCollegeOverview'))
  ok(await f.api(f.school,'auth','setAccountDisabled',[f.a.id,true,await f.version(f.a.id)]))
  denied(await f.api(f.tokenA,'auth','getSession'))
  await f.db.exec('SET ROLE fitness_runtime')
  assert.equal((await f.db.query('SELECT count(*) AS n FROM fitness.college_access')).rows[0].n,1)
  await f.db.exec('RESET ROLE; SET ROLE authenticated')
  await assert.rejects(f.db.query('SELECT * FROM fitness.college_access'),/permission denied/)
})

test('学校可切换普通管理角色，角色收回后旧令牌失去全校权限；授权审计失败整笔回滚',async t=>{
  const f=await fixture(t),q={page:1,pageSize:20}
  ok(await f.grant(f.a.id,{role:'administrator',college:undefined,permissions:[]}))
  assert.equal(ok(await f.api(f.tokenA,'auth','getSession')).access.level,'school')
  assert.equal(ok(await f.api(f.tokenA,'admin','getStudentPage',[q])).total,4)
  assert.equal((await f.db.query('SELECT 1 FROM fitness.college_access WHERE account_id=$1',[f.a.id])).rows.length,0)
  ok(await f.grant(f.a.id,{role:'checkin_staff',college:undefined,permissions:[]}))
  assert.equal(ok(await f.api(f.tokenA,'auth','getSession')).access.level,'staff')
  denied(await f.api(f.tokenA,'admin','getStudentPage',[q]))
  denied(await f.api(f.tokenA,'auth','setAccountAccess',[{accountId:f.a.id,version:await f.version(f.a.id),role:'administrator'}]))
  const version=await f.version(f.a.id)
  await f.db.exec("CREATE FUNCTION fitness.reject_grant_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='set_account_access' THEN RAISE EXCEPTION 'test-audit-unavailable'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_grant_audit BEFORE INSERT ON fitness.admin_events FOR EACH ROW EXECUTE FUNCTION fitness.reject_grant_audit();")
  denied(await f.grant(f.a.id,{permissions:['reports.view']}),'INTERNAL_ERROR')
  assert.equal(await f.version(f.a.id),version)
  assert.equal(ok(await f.api(f.tokenA,'auth','getSession')).access.level,'staff')
  assert.equal((await f.db.query('SELECT 1 FROM fitness.college_access WHERE account_id=$1',[f.a.id])).rows.length,0)
})
