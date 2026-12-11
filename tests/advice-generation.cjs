const assert=require('node:assert/strict'),{test}=require('node:test')
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto')
const ts=require('../cloudfunctions/node_modules/typescript')
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},fileName:f}).outputText,f)
const {getAiSettings,saveAiSettings}=require('../cloudfunctions/backend/advice-settings.ts')
const {getAdviceStatus}=require('../cloudfunctions/backend/advice-status.ts')
const {processAdviceJobs,mergeNarrative}=require('../cloudfunctions/backend/advice-worker.ts')
const base={status:'ready',focus:['肺活量'],shorts:[{item:'肺活量',value:0,score:0,severity:'重度',peerAvg:null}],weaks:[],weeks:[1,2,3,4].map(week=>({week,stage:'阶段',stageNote:'规则说明',setsAdd:0,days:[{week,day:1,item:'肺活量',severity:'轻度',minutes:15,setsAdd:0,actions:['动作库原文'],tip:'动作库要点',note:''}]})),note:'规则说明',disclaimer:'按体育老师指导安排锻炼。'}
const narrative={summary:'结合本次成绩，优先关注重点项目。',note:'保持规律练习。',reasons:{肺活量:'本次该项目需要重点关注。'},weeklyNotes:['适应阶段','巩固阶段','提升阶段','回顾阶段']}
async function fixture(t){
 const {PGlite}=require('../cloudfunctions/node_modules/@electric-sql/pglite')
 const db=new PGlite();t.after(()=>db.close())
 await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE fitness_runtime;')
 const dir=path.resolve(__dirname,'../database/migrations')
 for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.sql')).sort())await db.exec(fs.readFileSync(path.join(dir,name),'utf8'))
 let queue=Promise.resolve()
 const pool={async connect(){const before=queue;let release;queue=new Promise(r=>release=r);await before;return {query:async(s,p)=>{const result=await db.query(s,p);return {...result,rowCount:result.affectedRows}},release}}}
 const actor={accountId:randomUUID(),roles:['super_administrator'],access:{level:'system'}}
 const student=randomUUID(),report=randomUUID(),batch=randomUUID()
 await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,cloudbase_uid) VALUES($1,'cloudbase','test','school','school')",[actor.accountId])
 await db.query("INSERT INTO fitness.students(id,student_no,name,sex,college_year,college,class_name) VALUES($1,'20260001','测试学生','male',1,'甲学院','一班')",[student])
 await db.query("INSERT INTO fitness.result_batches(id,name,academic_year_start,test_date,published,published_at,published_by,created_by) VALUES($1,'批次',2026,current_date-3,true,clock_timestamp()-interval '72 hours',$2,$2)",[batch,actor.accountId])
 await db.query("INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,sex_snapshot,college_year_snapshot,scoring_version,standard_score,bonus_score,total_score,grade,updated_at) VALUES($1,$2,$3,'20260001','测试学生','male',1,'college-2014-v1',70,0,70,'及格',clock_timestamp()-interval '72 hours')",[report,batch,student])
 await db.query('INSERT INTO fitness.analysis_personal(report_id,payload) VALUES($1,$2::jsonb)',[report,JSON.stringify({sourceVersion:1,建议:base})])
 async function enable(){const config=await getAiSettings(pool,actor);return saveAiSettings(pool,actor,{...config,enabled:true,model:'configured-model',endpoint:'https://school-model.example/v1'})}
 return {db,pool,actor,student,report,batch,enable}
}
test('模型配置：系统管理员授权、真实保存、版本冲突、地址及密钥引用校验',async t=>{
 const f=await fixture(t),cfg=await getAiSettings(f.pool,f.actor)
 assert.equal(cfg.delayHours,48);assert.equal(cfg.enabled,false)
 await assert.rejects(getAiSettings(f.pool,{accountId:randomUUID(),roles:['college_administrator']}),e=>e.code==='FORBIDDEN')
 await assert.rejects(getAiSettings(f.pool,{accountId:randomUUID(),roles:['administrator']}),e=>e.code==='FORBIDDEN')
 await assert.rejects(saveAiSettings(f.pool,f.actor,{...cfg,enabled:true}),e=>e.code==='INVALID_ARGUMENT')
 await assert.rejects(saveAiSettings(f.pool,f.actor,{...cfg,secretRef:'actual-secret-value'}),e=>e.code==='INVALID_ARGUMENT')
 await assert.rejects(saveAiSettings(f.pool,f.actor,{...cfg,endpoint:'https://user:password@model.example'}),e=>e.code==='INVALID_ARGUMENT')
 const saved=await f.enable();assert.equal(saved.version,cfg.version+1)
 await assert.rejects(saveAiSettings(f.pool,f.actor,cfg),e=>e.code==='CONFLICT')
 const events=await f.db.query("SELECT action FROM fitness.admin_events WHERE actor_id=$1",[f.actor.accountId]);assert.equal(events.rows[0].action,'ai_settings_saved')
 const rights=(await f.db.query("SELECT has_table_privilege('anon','fitness.ai_settings','SELECT') AS access")).rows[0];assert.equal(rights.access,false)
})
test('48小时、成绩归属、免测缺测、生成、并发去重及修订失效',async t=>{
 const f=await fixture(t)
 assert.equal((await getAdviceStatus(f.pool,f.student,f.report)).status,'disabled')
 await f.enable()
 await f.db.query("UPDATE fitness.fitness_reports SET updated_at=clock_timestamp()-interval '24 hours' WHERE id=$1",[f.report])
 assert.equal((await getAdviceStatus(f.pool,f.student,f.report)).status,'waiting')
 assert.deepEqual(await processAdviceJobs(f.pool,async()=>{throw Error('not due')}),{processed:0,completed:0})
 await f.db.query("UPDATE fitness.fitness_reports SET updated_at=clock_timestamp()-interval '72 hours' WHERE id=$1",[f.report])
 let calls=0
 const run=()=>processAdviceJobs(f.pool,async input=>{calls++;input.baseline.shorts[0].score=100;return narrative})
 const results=await Promise.all([run(),run()])
 assert.equal(calls,1);assert.equal(results.reduce((n,r)=>n+r.completed,0),1)
 const ready=await getAdviceStatus(f.pool,f.student,f.report)
 assert.equal(ready.status,'ready');assert(ready.generatedAt)
 assert.equal(ready.advice.summary,narrative.summary);assert.equal(ready.advice.shorts[0].score,0,'adapter cannot change stored score')
 assert.deepEqual(ready.advice.weeks[0].days[0].actions,['动作库原文'])
 await assert.rejects(getAdviceStatus(f.pool,randomUUID(),f.report),e=>e.code==='NOT_FOUND')
 await f.db.query('UPDATE fitness.fitness_reports SET version=version+1,updated_at=clock_timestamp() WHERE id=$1',[f.report])
 const stale=await getAdviceStatus(f.pool,f.student,f.report);assert.equal(stale.status,'stale');assert.equal(stale.advice,null)
 await f.db.query("UPDATE fitness.fitness_reports SET source='exempt' WHERE id=$1",[f.report]);assert.equal((await getAdviceStatus(f.pool,f.student,f.report)).status,'exempt')
 await f.db.query("UPDATE fitness.fitness_reports SET source='import',standard_score=NULL,total_score=NULL WHERE id=$1",[f.report]);assert.equal((await getAdviceStatus(f.pool,f.student,f.report)).status,'incomplete')
 await f.db.query('UPDATE fitness.result_batches SET published=false,published_at=NULL,published_by=NULL WHERE id=$1',[f.batch])
 await assert.rejects(getAdviceStatus(f.pool,f.student,f.report),e=>e.code==='NOT_FOUND')
})
test('模型失败有限重试，租约恢复，处理中修订阻止写回旧方案',async t=>{
 const f=await fixture(t);await f.enable()
 let calls=0
 for(let i=0;i<4;i++){
  await processAdviceJobs(f.pool,async()=>{calls++;throw Error('secret error must not be returned')})
  await f.db.query("UPDATE fitness.advice_jobs SET next_attempt_at=clock_timestamp()-interval '1 minute'")
 }
 assert.equal(calls,3);assert.equal((await getAdviceStatus(f.pool,f.student,f.report)).status,'failed')
 await f.db.query("UPDATE fitness.advice_jobs SET attempts=0,status='generating',lease_until=clock_timestamp()-interval '1 minute'")
 const result=await processAdviceJobs(f.pool,async()=>{
  assert.equal((await getAdviceStatus(f.pool,f.student,f.report)).status,'generating')
  await f.db.query('UPDATE fitness.fitness_reports SET version=version+1 WHERE id=$1',[f.report]);return narrative
 })
 assert.equal(result.completed,0)
 assert.equal((await f.db.query("SELECT count(*) AS n FROM fitness.advice_jobs WHERE status='ready'")).rows[0].n,0)
})
test('结构化文案拒绝未知项目和不匹配周数',()=>{
 assert.throws(()=>mergeNarrative(base,{...narrative,reasons:{未知项目:'原因'}}))
 assert.throws(()=>mergeNarrative(base,{...narrative,weeklyNotes:[]}))
 const value=mergeNarrative(base,narrative);assert.equal(value.shorts[0].score,0)
})


test('模型连接测试：实际HTTP、草稿参数、权限、密钥、白名单、限流及错误脱敏',async t=>{
 const f=await fixture(t)
 const {testModelConnection}=require('../cloudfunctions/backend/model-connection.ts')
 const http=require('node:http')
 let requestBody,requestPath
 const server=http.createServer(async(req,res)=>{
  requestPath=req.url;let data='';for await(const c of req)data+=c
  requestBody=JSON.parse(data);res.setHeader('content-type','application/json');res.end(JSON.stringify({message:{content:'OK'}}))
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)))
 const origin='http://127.0.0.1:'+server.address().port
 const config={...(await getAiSettings(f.pool,f.actor)),provider:'ollama',endpoint:origin,model:'test-model'}
 const env={FITNESS_LLM_ALLOWED_ORIGINS:origin}
 const result=await testModelConnection(f.pool,f.actor,config,{env})
 assert.equal(result.ok,true,JSON.stringify({result,requestPath,requestBody}));assert(result.elapsedMs>=0);assert.equal(requestBody.model,'test-model');assert.equal(requestBody.stream,false);assert.equal(requestPath,'/api/chat')
 assert.equal((await getAiSettings(f.pool,f.actor)).model,'','test does not save draft')
 assert.equal((await testModelConnection(f.pool,f.actor,config,{env})).ok,false,'rate limit')
 await assert.rejects(testModelConnection(f.pool,{accountId:randomUUID(),roles:['college_administrator']},config,{env}),e=>e.code==='FORBIDDEN')
 assert.match((await testModelConnection(f.pool,f.actor,config,{env:{}})).message,/白名单/)
 const cloud={...config,provider:'openai-compatible',endpoint:'https://api.deepseek.com/v1'}
 assert.match((await testModelConnection(f.pool,f.actor,cloud,{env:{}})).message,/密钥/)
 await f.db.query("DELETE FROM fitness.admin_events WHERE action='ai_connection_test'")
 let target
 const secret='private-key-not-for-client'
 const failed=await testModelConnection(f.pool,f.actor,cloud,{env:{FITNESS_LLM_API_KEY:secret},request:async(url,options)=>{target=String(url);assert.equal(options.redirect,'error');assert.equal(options.headers.authorization,'Bearer '+secret);return new Response(secret,{status:401})}})
 assert.equal(target,'https://api.deepseek.com/v1/chat/completions');assert.equal(failed.ok,false);assert(!JSON.stringify(failed).includes(secret));assert.match(failed.message,/认证失败/)
 await f.db.query("DELETE FROM fitness.admin_events WHERE action='ai_connection_test'")
 const timed=await testModelConnection(f.pool,f.actor,cloud,{env:{FITNESS_LLM_API_KEY:secret},request:async()=>{throw new DOMException('secret','TimeoutError')}})
 assert.match(timed.message,/超时/)
})
