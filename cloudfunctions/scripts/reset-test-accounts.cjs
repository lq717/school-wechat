// 按用户明确授权更换测试登录身份。密码只写入本机DPAPI状态和忽略目录中的交付MD。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {load,protect,call,managementClient}=require('./business-admin.cjs')
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'.local-tools/account-reset-20261207'),file=path.join(dir,'state.protected.json'),envId='sports-project-dev-d0c0vbf2ec085'
let state,phase='state'
function save(){fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(file,JSON.stringify({protectedState:protect(JSON.stringify(state))})+'\n')}
function password(prefix,index){return 'Lsnu'+prefix+String(index).padStart(2,'0')+'!'+crypto.randomBytes(4).toString('hex')}
function safeId(v){assert.match(v,/^[a-f0-9-]{36}$/);return "'"+v+"'"}
async function initialize(){
 if(fs.existsSync(file)){state=JSON.parse(protect(JSON.parse(fs.readFileSync(file,'utf8')).protectedState,true));assert.equal(state.envId,envId);return}
 const current=load(),system=await call('auth','login',[current.username,protect(current.protectedPassword,true)]);assert(system.roles.includes('super_administrator'))
 const platform=await managementClient().DescribeUserList({EnvId:envId,PageNo:1,PageSize:100});assert((platform.Data?.Total||0)<=100)
 const oldAccounts=(await call('auth','getAccounts',[{page:1,pageSize:100}],system.accessToken)).items;assert(oldAccounts.length<100)
 state={envId,scope:'LSNU',oldAccounts,oldUsers:platform.Data.UserList.filter(u=>u.Type==='externalUser').map(u=>({uid:u.Uid,username:u.Name||''})),oldSystem:system,accounts:[],colleges:['测试学院一','测试学院二'],students:[],cleanupComplete:false}
 for(let i=1;i<=8;i++)state.students.push({studentNo:'991207'+String(i).padStart(6,'0'),name:'测试学生'+String(i).padStart(2,'0'),sex:i%2?'男':'女',year:1,college:state.colleges[i<=4?0:1],className:i<=4?'测试一班':'测试二班'})
 for(const [role,prefix,n]of [['super_administrator','system',1],['administrator','school',2],['college_administrator','college',2],['checkin_staff','teacher',2],['student','student',8]])for(let i=1;i<=n;i++)state.accounts.push({username:prefix+String(i).padStart(2,'0'),role,index:i,password:password(prefix==='student'?'Stu':prefix==='teacher'?'Tea':prefix==='school'?'Sch':prefix==='college'?'Col':'Sys',i)})
 save()
}
async function create(){
 const token=state.oldSystem.accessToken
 // 先预录新的学校账号，经真实登录后用于学院目录和学生名单登记。
 const ordered=[...state.accounts.filter(a=>a.role==='administrator'),...state.accounts.filter(a=>a.role!=='administrator')]
 for(const account of ordered){
  phase='provision_'+account.username
  if(['college_administrator','student'].includes(account.role)&&!state.rosterPrepared){
   const school=state.accounts.find(a=>a.role==='administrator');assert(school.session)
   const list=await call('admin','getColleges',[],school.session.accessToken)
   for(const name of state.colleges)if(!list.some(c=>c.name===name))await call('admin','saveCollege',[{name}],school.session.accessToken)
   const existing=await call('admin','getStudentPage',[{page:1,pageSize:20,search:'991207'}],school.session.accessToken)
   if(!existing.total){const csv='学号,姓名,性别,年级,学院,班级\n'+state.students.map(p=>[p.studentNo,p.name,p.sex,p.year,p.college,p.className].join(',')).join('\n');assert.equal(await call('admin','importStudents',[csv],school.session.accessToken),8)}
   const page=await call('admin','getStudentPage',[{page:1,pageSize:20,search:'991207'}],school.session.accessToken);assert.equal(page.total,8)
   for(const person of state.students){const row=page.items.find(p=>p.studentNo===person.studentNo);assert(row&&row.name===person.name&&row.college===person.college);person.id=row.id}
   state.rosterPrepared=true;save()
  }
  if(!account.id){
   const existing=(await call('auth','getAccounts',[{page:1,pageSize:20,search:account.username}],token)).items.find(a=>a.username===account.username)
   if(existing){assert(!state.oldAccounts.some(a=>a.id===existing.id));account.id=existing.id;account.uid=existing.uid}
   else{const input={username:account.username,password:account.password,...(account.role==='student'?{studentId:state.students[account.index-1].id}:{role:account.role==='super_administrator'?'administrator':account.role}),...(account.role==='college_administrator'?{college:state.colleges[account.index-1],permissions:['students.view','reports.view','reports.export']}:{})};const result=await call('auth','provisionAccount',[input],token);account.id=result.id;account.uid=result.uid}
   save()
  }
  account.session=await call('auth','login',[account.username,account.password]);assert.equal(account.session.uid,account.uid)
  const expected=account.role==='super_administrator'?'administrator':account.role
  if(account.role==='student'){assert.deepEqual(account.session.roles,[]);assert.equal(account.session.student.id,state.students[account.index-1].id)}else assert(account.session.roles.includes(expected))
  account.loginVerified=true;save();console.log(JSON.stringify({created:true,username:account.username,role:account.role,loginVerified:true}))
 }
 const primary=state.accounts.find(a=>a.role==='super_administrator'),oldIds=state.oldAccounts.map(a=>safeId(a.id)).join(','),id=safeId(primary.id),actor=safeId(state.oldSystem.uid)
 const sql=`BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('fitness:account-reset:20261207',0));
DO $$ BEGIN IF (SELECT count(*) FROM fitness.accounts WHERE provider_scope='LSNU' AND id IN (${state.accounts.map(a=>safeId(a.id)).join(',')}) AND NOT disabled AND cloudbase_uid IS NOT NULL)<>15 THEN RAISE EXCEPTION 'NEW_ACCOUNTS_NOT_READY'; END IF; END $$;
DELETE FROM fitness.admin_roles WHERE account_id IN (${oldIds}) OR account_id=${id};
INSERT INTO fitness.admin_roles(account_id,role,granted_by) VALUES(${id},'super_administrator',${actor});
DELETE FROM fitness.wechat_identities WHERE account_id IN (${oldIds});
UPDATE fitness.student_bindings SET revoked_at=clock_timestamp() WHERE account_id IN (${oldIds}) AND revoked_at IS NULL;
DELETE FROM fitness.college_access WHERE account_id IN (${oldIds});
DELETE FROM fitness.password_credentials WHERE account_id IN (${oldIds});
DELETE FROM fitness.account_sessions WHERE account_id IN (${oldIds});
UPDATE fitness.accounts SET disabled=true,cloudbase_uid=NULL,subject='retired_'||substr(replace(id::text,'-',''),1,16),version=version+1 WHERE id IN (${oldIds}) AND provider_scope='LSNU';
INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES('${crypto.randomUUID()}',${id},'replace_test_accounts',${id});
COMMIT;
SELECT count(*) AS active_new_accounts FROM fitness.accounts WHERE id IN (${state.accounts.map(a=>safeId(a.id)).join(',')}) AND NOT disabled;`
 fs.writeFileSync(path.join(dir,'switch-and-retire.sql'),sql+'\n');state.sqlPrepared=true;save();console.log(JSON.stringify({newAccounts:15,oldBusinessAccounts:state.oldAccounts.length,oldExternalIdentities:state.oldUsers.length,switchSqlPrepared:true}))
}
async function finish(){
 if(state.cleanupExplicitlyApproved!==true)throw Object.assign(new Error(),{code:'CLEANUP_REQUIRES_EXPLICIT_APPROVAL'})
 const system=state.accounts.find(a=>a.role==='super_administrator');system.session=await call('auth','login',[system.username,system.password]);assert.deepEqual(system.session.roles,['super_administrator']);save()
 if(!state.platformOldDeleted){const response=await managementClient().DeleteUsers({EnvId:envId,Uids:state.oldUsers.map(u=>u.uid)});state.platformDeleteRequestId=response.RequestId;state.platformOldDeleted=true;save()}
 const listed=await managementClient().DescribeUserList({EnvId:envId,PageNo:1,PageSize:100}),users=listed.Data.UserList
 assert(!users.some(u=>state.oldUsers.some(old=>old.uid===u.Uid)))
 const rows=(await call('auth','getAccounts',[{page:1,pageSize:100}],system.session.accessToken)).items
 assert(rows.filter(x=>!x.disabled).length===15);assert.equal(rows.filter(x=>x.roles.includes('super_administrator')).length,1)
 for(const account of state.accounts){
  phase='verify_'+account.username;account.session=await call('auth','login',[account.username,account.password]);const row=rows.find(x=>x.id===account.id);assert(row&&!row.disabled&&row.uid===account.uid)
  assert.deepEqual(account.session.roles,account.role==='student'?[]:[account.role]);if(account.role==='student')assert.equal(account.session.student.id,state.students[account.index-1].id)
  save();console.log(JSON.stringify({verified:true,username:account.username,role:account.role}))
 }
 state.cleanupComplete=true;save()
 const labels={super_administrator:'系统超管',administrator:'学校管理员',college_administrator:'学院管理员',checkin_staff:'教师',student:'学生'}
 const lines=['# 体育项目云端测试账号','', '更新日期：2026-12-07。学校：乐山师范学院（LSNU）。','', '## Web 管理端','', '[打开 Web 管理端](https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com/)', '', '| 角色 | 账号 | 密码 | 数据范围 |','| --- | --- | --- | --- |']
 for(const a of state.accounts.filter(a=>['super_administrator','administrator','college_administrator'].includes(a.role)))lines.push(`| ${labels[a.role]} | ${a.username} | ${a.password} | ${a.role==='super_administrator'?'账号、模型及系统管理':a.role==='administrator'?'学校业务管理':state.colleges[a.index-1]} |`)
 lines.push('','按确认保留唯一超管，因此Web共5个账号（1+2+2）。','', '## 微信小程序','', 'AppID：wx10df80d6d2eb526a；云环境：sports-project-dev-d0c0vbf2ec085。','', '| 身份 | 账号 | 密码 | 学号 / 范围 |','| --- | --- | --- | --- |')
 for(const a of state.accounts.filter(a=>['student','checkin_staff'].includes(a.role)))lines.push(`| ${labels[a.role]} | ${a.username} | ${a.password} | ${a.role==='student'?state.students[a.index-1].studentNo+' · '+state.students[a.index-1].college:'教师入口：现场签到'} |`)
 lines.push('','## 登录说明','', '- Web使用上面5个Web账号，小程序学生/教师分别选择对应入口。学校管理账号和系统账号不用于学生身份。','- 新账号已在真实云端创建、关联名单或角色并验证密码。学生初始没有预约、成绩或免测记录；不把旧学生成绩复制给新身份。','- 新账号尚未绑定微信。连接云端不等于已绑定；首次在小程序成功登录后才记录可信微信关联。','- 当前规则是一名微信用户关联一个学校账号。同一微信轮流登录不同账号会出现关联冲突，需要管理员处理原关联；不会自动换绑。Web登录不需要微信绑定。','- 旧学校账号的登录身份已删除，业务账号已停用和去标识，旧微信关联已清理；历史预约、成绩和审计保留。平台内置管理身份、数据库账号和云端基础设施凭据没有删除。','- 本文件含明文测试密码，仅保存在本机忽略目录，不上传静态托管或提交Git。', '')
 fs.writeFileSync(path.join(dir,'体育项目测试账号.md'),lines.join('\n'),'utf8')
 fs.writeFileSync(path.join(root,'cloudfunctions/.env.business-admin.local'),JSON.stringify({envId,scope:'LSNU',username:system.username,uid:system.uid,protectedPassword:protect(system.password),status:'platform_created'},null,2)+'\n')
 fs.writeFileSync(path.join(root,'cloudfunctions/.env.business-session.local'),JSON.stringify({envId,username:system.username,protectedSession:protect(JSON.stringify(system.session))})+'\n')
 console.log(JSON.stringify({complete:true,miniProgramAccounts:10,webAccounts:5,oldIdentitiesDeleted:state.oldUsers.length,passwordsPrinted:false,markdown:path.join(dir,'体育项目测试账号.md')}))
}
async function retainOld(){
 state.cleanupExplicitlyApproved=false;state.cleanupDecision='retain_old_accounts_and_wechat_bindings';save()
 const config=load(),session=await call('auth','login',[config.username,protect(config.protectedPassword,true)]);assert.deepEqual(session.roles,['super_administrator'])
 const placeholder=state.accounts.find(a=>a.username==='system01')
 if(placeholder){
  const row=(await call('auth','getAccounts',[{page:1,pageSize:20,search:'system01'}],session.accessToken)).items.find(a=>a.id===placeholder.id);assert(row)
  if(!row.disabled)await call('auth','setAccountDisabled',[row.id,true,row.version],session.accessToken)
  state.disabledPlaceholder={username:placeholder.username,id:placeholder.id,disabled:true};state.accounts=state.accounts.filter(a=>a.id!==placeholder.id)
 }
 if(!state.accounts.some(a=>a.uid===session.uid))state.accounts.unshift({username:config.username,uid:session.uid,id:session.uid,password:protect(config.protectedPassword,true),role:'super_administrator',index:1,retained:true})
 save()
 for(const account of state.accounts){
  phase='verify_'+account.username;account.session=await call('auth','login',[account.username,account.password]);assert.equal(account.session.uid,account.uid);assert.deepEqual(account.session.roles,account.role==='student'?[]:[account.role]);if(account.role==='student')assert.equal(account.session.student.id,state.students[account.index-1].id)
  account.loginVerified=true;save();console.log(JSON.stringify({verified:true,username:account.username,role:account.role}))
 }
 assert.equal(state.accounts.length,15)
 const labels={super_administrator:'系统超管（保留原账号）',administrator:'学校管理员',college_administrator:'学院管理员',checkin_staff:'教师',student:'学生'}
 const lines=['# 乐山师范学院体育项目：云端测试账号','', '更新日期：2026-12-07；学校标识：LSNU。','', '## Web 管理端','', '[点击打开 Web 管理端](https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com/)', '', '| 角色 | 账号 | 密码 | 数据范围 |','| --- | --- | --- | --- |']
 for(const a of state.accounts.filter(a=>['super_administrator','administrator','college_administrator'].includes(a.role)))lines.push(`| ${labels[a.role]} | ${a.username} | ${a.password} | ${a.role==='super_administrator'?'系统与账号管理':a.role==='administrator'?'学校业务管理':state.colleges[a.index-1]} |`)
 lines.push('','按确认采用唯一超管、2个学校管理员、2个学院管理员，共5个Web账号。原超管密码未修改。','', '## 微信小程序','', 'AppID：wx10df80d6d2eb526a；云环境：sports-project-dev-d0c0vbf2ec085。','', '| 序号 | 身份 / 登录入口 | 账号 | 密码 | 学号 / 数据范围 |','| --- | --- | --- | --- | --- |')
 let n=0;for(const a of state.accounts.filter(a=>['student','checkin_staff'].includes(a.role)).sort((a,b)=>(a.role==='student'?0:1)-(b.role==='student'?0:1)||a.index-b.index))lines.push(`| ${++n} | ${labels[a.role]} | ${a.username} | ${a.password} | ${a.role==='student'?state.students[a.index-1].studentNo+' · '+state.students[a.index-1].college:'教师入口：现场签到'} |`)
 lines.push('','## 使用说明','', '- 上述账号均已在真实云端验证密码登录，不是本地Mock账号。学生01—04属于测试学院一，05—08属于测试学院二。','- 新学生账号已关联各自名单，初始没有预约和成绩记录；没有把旧学生历史成绩复制给新身份。','- 连接云端不等于绑定微信。新建账号目前尚未绑定微信，首次在小程序成功登录后才建立可信关联。','- 每个微信当前只关联一个学校账号。已有旧微信关联按要求保留；使用这个已关联微信登录另一个学校账号会出现关联冲突。需使用其他微信首次登录，或以后单独授权处理原关联。Web登录无需微信绑定。','- 学生账号选择学生入口，教师账号选择教师入口。学院账号用于Web本院管理，不作为全校手机签到账号。','- 按最后确认保留所有旧账号、旧超管和旧微信关联，未执行旧账号删除、停用、去标识或解绑。为交接临时创建的system01已停用，不作为交付账号。','- 本文件包含明文测试密码，仅保存在本机忽略目录；不提交Git、不上传Web静态托管。','')
 fs.writeFileSync(path.join(dir,'体育项目测试账号.md'),lines.join('\n'),'utf8');state.documentationComplete=true;save()
 console.log(JSON.stringify({complete:true,miniProgramAccounts:10,webAccounts:5,newActiveAccounts:14,retainedSuper:config.username,oldAccountsPreserved:true,oldBindingsPreserved:true,passwordsPrinted:false,markdown:path.join(dir,'体育项目测试账号.md')}))
}
async function main(){await initialize();if(process.argv.includes('--create'))await create();else if(process.argv.includes('--finish'))await finish();else if(process.argv.includes('--retain-old'))await retainOld();else console.log(JSON.stringify({prepared:true,accounts:state.accounts.length}))}
if(require.main===module)main().catch(e=>{try{if(state){state.lastError={phase,code:e.code||'ACCOUNT_RESET_FAILED'};save()}}catch{}console.error(JSON.stringify({success:false,phase,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:'ACCOUNT_RESET_FAILED'}));process.exitCode=1})
