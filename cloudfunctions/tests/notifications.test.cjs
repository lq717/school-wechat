const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto')
const {PGlite}=require('@electric-sql/pglite')
const {createBackend}=require('../dist/.build/cloudfunctions/backend')
const {createAuthProvider}=require('./support/auth-provider.cjs')
const password='Notice-test-password-123!'
function ok(r){assert.equal(r.success,true,JSON.stringify(r));return r.data}
function fails(r,code){assert.equal(r.success,false,JSON.stringify(r));assert.equal(r.error.code,code)}
test('通知发布按对象与学院隔离，快照送达、详情确认阅读、幂等发布和所有名单服务端分页',async t=>{
 const db=new PGlite();t.after(()=>db.close())
 await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE fitness_runtime;')
 const dir=path.resolve(__dirname,'../../database/migrations')
 for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.sql')).sort())await db.exec(fs.readFileSync(path.join(dir,name),'utf8'))
 let queue=Promise.resolve()
 const pool={async connect(){const before=queue;let release;queue=new Promise(r=>release=r);await before;return {query:async(sql,args)=>{const r=await db.query(sql,args);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length}},release}}}
 const provider=createAuthProvider(),backend=createBackend(pool,{scope:'notice-test',credentialKey:'ab'.repeat(32)},provider)
 const call=(token,action,args=[])=>backend.dispatch('auth',{action,args,...(token?{accessToken:token}:{})})
 const schoolId=randomUUID()
 await provider.ensureUser({uid:schoolId,username:'school-admin',password})
 await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,cloudbase_uid) VALUES($1,'cloudbase','notice-test','school-admin',$2)",[schoolId,schoolId])
 await db.query("INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,'administrator')",[schoolId])
 const school=ok(await call(null,'login',['school-admin',password])).accessToken
 const systemId=randomUUID()
 await provider.ensureUser({uid:systemId,username:'system-admin',password})
 await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,cloudbase_uid) VALUES($1,'cloudbase','notice-test','system-admin',$2)",[systemId,systemId])
 await db.query("INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,'super_administrator')",[systemId])
 const system=ok(await call(null,'login',['system-admin',password])).accessToken
 const collegeIds=[]
 for(const name of ['甲学院','乙学院'])collegeIds.push(ok(await backend.dispatch('admin',{action:'saveCollege',args:[{name}],accessToken:school})).id)
 const accounts={}
 for(const [username,college,role,disabled] of [['college-a','甲学院','college_administrator'],['college-b','乙学院','college_administrator'],['student-a','甲学院'],['student-b','乙学院'],['disabled-a','甲学院',undefined,true]]){
  let studentId
  if(!role){studentId=randomUUID();await db.query("INSERT INTO fitness.students(id,student_no,name,sex,college_year,college,class_name) VALUES($1,$2,$2,'male',1,$3,'一班')",[studentId,username,college])}
  const account=ok(await call(system,'provisionAccount',[{username,password,...(role?{role,college,permissions:[]}:{studentId})}]))
  const token=ok(await call(null,'login',[username,password])).accessToken
  if(disabled)ok(await call(system,'setAccountDisabled',[account.id,true,Number((await db.query('SELECT version FROM fitness.accounts WHERE id=$1',[account.id])).rows[0].version)]))
  accounts[username]={...account,token}
 }
 const page={page:1,pageSize:1}
 const inbox=token=>call(token,'getMessagePage',[page]).then(ok)
 async function save(audience,ids=[]){return ok(await call(school,'saveNotification',[{title:'体测通知',body:'第一段\n第二段 <script>alert(1)</script>',category:'arrangement',audience,collegeIds:ids}]))}
 let draft=await save('students',[collegeIds[0]])
 assert.equal((await inbox(accounts['student-a'].token)).total,0)
 fails(await call(accounts['college-a'].token,'saveNotification',[{title:'越权通知',body:'测试内容',category:'arrangement',audience:'college_admin',collegeIds:[]}]),'FORBIDDEN')
 fails(await call(accounts['student-a'].token,'getNotificationReceipts',[{...page,id:draft.id}]),'FORBIDDEN')
 fails(await call(accounts['student-a'].token,'getMessage',[draft.id]),'NOT_FOUND')
 fails(await call(school,'saveNotification',[{...draft,version:99}]),'VERSION_CONFLICT')
 let published=ok(await call(school,'publishNotification',[draft]))
 assert.equal(published.recipients,1);assert.equal(published.readCount,0)
 assert.equal(ok(await call(school,'publishNotification',[draft])).recipients,1)
 assert.equal((await inbox(accounts['student-b'].token)).total,0)
 assert.equal((await inbox(accounts['college-a'].token)).total,0)
 let messages=await inbox(accounts['student-a'].token)
 assert.equal(messages.total,1);assert.equal(messages.unread,1);assert.equal(messages.items[0].readAt,null)
 fails(await call(accounts['student-b'].token,'getMessage',[draft.id]),'NOT_FOUND')
 const opened=ok(await call(accounts['student-a'].token,'getMessage',[draft.id]))
 assert(opened.readAt);assert.match(opened.body,/第二段/)
 assert.equal(ok(await call(accounts['student-a'].token,'getMessage',[draft.id])).readAt,opened.readAt)
 assert.equal((await inbox(accounts['student-a'].token)).unread,0)
 fails(await call(school,'saveNotification',[published]),'VERSION_CONFLICT')
 const receipt=ok(await call(school,'getNotificationReceipts',[{...page,id:draft.id}]))
 assert.equal(receipt.total,1);assert.equal(receipt.items[0].username,'student-a');assert(receipt.items[0].read_at)
 const all=await save('students');assert.equal(ok(await call(school,'publishNotification',[all])).recipients,2)
 messages=await inbox(accounts['student-a'].token);assert.equal(messages.total,2);assert.equal(messages.items.length,1)
 assert.equal(ok(await call(accounts['student-a'].token,'getMessagePage',[{...page,page:2}])).items.length,1)
 const allReceipts=ok(await call(school,'getNotificationReceipts',[{...page,id:all.id}]))
 assert.equal(allReceipts.total,2);assert.equal(allReceipts.items.length,1)
 const college=await save('college_admin',[collegeIds[0]])
 assert.equal(ok(await call(school,'publishNotification',[college])).recipients,1)
 assert.equal((await inbox(accounts['college-a'].token)).total,1)
 assert.equal((await inbox(accounts['college-b'].token)).total,0)
 assert.equal((await inbox(accounts['student-a'].token)).total,2)
 assert.equal(ok(await call(school,'getNotificationPage',[page])).total,3)
 assert.equal(ok(await call(school,'getNotificationPage',[page])).items.length,1)
 const managers=ok(await call(system,'getAccounts',[{...page,kind:'managers'}]))
 assert.equal(managers.total,4);assert.equal(managers.items.length,1);assert(managers.items[0].roles.length)
 const students=ok(await call(system,'getAccounts',[{page:1,pageSize:20,kind:'students'}]))
 assert.equal(students.total,3);assert(students.items.every(a=>!a.roles.length))
 fails(await call(system,'getAccounts',[{...page,kind:'bad'}]),'INVALID_ARGUMENT')
 // College C03 reuses the same sender, preview, receipts and student inbox.
 const sid=(await db.query("SELECT id FROM fitness.students WHERE student_no='student-a'")).rows[0].id
 await db.query("UPDATE fitness.students SET major='测试专业' WHERE id=$1",[sid])
 const batch=randomUUID()
 await db.query("INSERT INTO fitness.result_batches(id,name,academic_year_start,test_date,published,published_at,published_by,created_by) VALUES($1,'定向提醒测试',2026,current_date,true,clock_timestamp(),$2,$2)",[batch,schoolId])
 await db.query("INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,sex_snapshot,college_year_snapshot,scoring_version,standard_score,bonus_score,total_score,grade) VALUES($1,$2,$3,'student-a','学生A','male',1,'college-2014-v1',50,0,50,'不及格')",[randomUUID(),batch,sid])
 const failedTarget={title:'需授权的锻炼提醒',body:'请按体育老师指导安排锻炼。',category:'arrangement',audience:'students',collegeIds:[],target:{mode:'failed'}}
 fails(await call(accounts['college-a'].token,'saveNotification',[failedTarget]),'FORBIDDEN')
 await db.query("UPDATE fitness.college_access SET permissions=ARRAY['reports.view'] WHERE account_id=$1",[accounts['college-a'].id])
 const reminder=ok(await call(accounts['college-a'].token,'saveNotification',[{title:'锻炼提醒',body:'请按体育老师指导安排锻炼。',category:'arrangement',audience:'students',collegeIds:[],target:{mode:'failed',academicYear:'2026—2027',major:'测试专业'}}]))
 assert.equal(reminder.originCollege,'甲学院')
 assert.equal(ok(await call(accounts['college-a'].token,'getNotificationTargetPage',[{...page,id:reminder.id}])).total,1)
 assert.equal(ok(await call(accounts['college-a'].token,'publishNotification',[reminder])).recipients,1)
 assert.equal((await inbox(accounts['student-a'].token)).total,3)
 assert.equal((await inbox(accounts['student-b'].token)).total,1)
 await db.query("UPDATE fitness.college_access SET permissions=ARRAY['reports.view'] WHERE account_id=$1",[accounts['college-b'].id])
 fails(await call(accounts['college-b'].token,'getNotificationReceipts',[{...page,id:reminder.id}]),'NOT_FOUND')
 assert.equal(ok(await call(accounts['college-a'].token,'getNotificationPage',[page])).total,1)
 const wrong={title:'跨院',body:'测试内容',category:'arrangement',audience:'students',collegeIds:[collegeIds[1]]}
 fails(await call(accounts['college-a'].token,'saveNotification',[wrong]),'FORBIDDEN')
 await db.query('UPDATE fitness.fitness_reports SET total_score=70,standard_score=70 WHERE batch_id=$1',[batch])
 const next=ok(await call(accounts['college-a'].token,'saveNotification',[{...wrong,collegeIds:[],target:{mode:'failed'}}]))
 assert.equal(ok(await call(accounts['college-a'].token,'getNotificationTargetPage',[{...page,id:next.id}])).total,0)
 const pending=ok(await call(accounts['college-a'].token,'saveNotification',[{...failedTarget,title:'发布时应重新校验权限'}]))
 await db.query("UPDATE fitness.college_access SET permissions='{}' WHERE account_id=$1",[accounts['college-a'].id])
 fails(await call(accounts['college-a'].token,'getNotificationPage',[page]),'FORBIDDEN')
 fails(await call(accounts['college-a'].token,'getNotificationTargetPage',[{...page,id:reminder.id}]),'FORBIDDEN')
 fails(await call(accounts['college-a'].token,'getNotificationReceipts',[{...page,id:reminder.id}]),'FORBIDDEN')
 fails(await call(accounts['college-a'].token,'saveNotification',[failedTarget]),'FORBIDDEN')
 fails(await call(accounts['college-a'].token,'publishNotification',[pending]),'FORBIDDEN')
 assert.equal((await inbox(accounts['college-a'].token)).total,1,'学院没有成绩查看权时仍可读取学校消息')

})
