const {test}=require('node:test')
const assert=require('node:assert/strict')
const config=require('../dist/.build/cloudfunctions/backend/config')
const base={PG_TENANT_TYPE:'DEDICATED',DATABASE_URL:'postgresql://fitness_app:local-test-only@10.0.0.8:5432/fitness',PGSSLMODE:'verify-full',NODE_ENV:'production'}
test('方案 B 的连接配置可限制池大小、事务等待并保持 TLS 校验',()=>{
 const options=config.poolOptionsFromEnv({...base,PG_POOL_MAX:'2',PG_LOCK_TIMEOUT_MS:'3000'})
 assert.equal(options.max,2)
 assert.equal(options.ssl.rejectUnauthorized,true)
 assert.equal(options.lock_timeout,3000)
 assert.equal(options.statement_timeout,10000)
 assert.equal(options.idle_in_transaction_session_timeout,15000)
})
test('拒绝共享形态、公网 IP、无效连接池和云端关闭证书校验',()=>{
 for(const change of [{PG_TENANT_TYPE:'SHARED'},{PG_POOL_MAX:'0'},{PG_POOL_MAX:'2.5'},{DATABASE_URL:'postgresql://u:p@8.8.8.8/db'},{DATABASE_URL:base.DATABASE_URL+'?ssl=false'},{DATABASE_URL:base.DATABASE_URL+'?statement_timeout=0'},{PGSSLMODE:'disable'},{DATABASE_URL:'not a connection string'}]){
   assert.throws(()=>config.poolOptionsFromEnv({...base,...change}),e=>e.code==='BACKEND_NOT_CONFIGURED')
 }
})
test('部署预算同时计入五个函数及版本发布时的连接余量',()=>{
 const {checkDeployment}=require('../scripts/deployment-preflight.cjs')
 const plan=JSON.parse(JSON.stringify(require('../deployment/plan-b.json')))
 const report=checkDeployment(plan,{})
 assert.equal(report.connectionBudget.steady,20)
 assert.equal(report.connectionBudget.withDeploymentAndReserve,50)
 assert(report.blockers.length>0,'缺少内网和数据库实际配置时不得报告可部署')
 plan.database.maxConnections=40
 const insufficient=checkDeployment(plan,{})
 assert(insufficient.blockers.some(x=>x.includes('连接预算')))
})
test('内网 DNS 检查拒绝任何公网解析结果，不连接或查询数据库',async()=>{
 const {checkPrivateDns}=require('../scripts/deployment-preflight.cjs')
 assert.equal(await checkPrivateDns('db.internal',async()=>[{address:'10.0.0.8'}]),true)
 assert.equal(await checkPrivateDns('db.internal',async()=>[{address:'10.0.0.8'},{address:'8.8.8.8'}]),false)
 assert.equal(await checkPrivateDns('db.internal',async()=>[]),false)
})

test('目标连接预算不能代替云端并发上限的实际读回',()=>{
 const {checkDeployment}=require('../scripts/deployment-preflight.cjs')
 const plan=JSON.parse(JSON.stringify(require('../deployment/plan-b.json')))
 for(const f of plan.functions)f.verifiedReservedMemoryMB=0
 const missing=checkDeployment(plan,{})
 assert.equal(missing.connectionBudget.steady,20)
 assert(missing.blockers.some(x=>x.includes('最大独占配额')))
 for(const f of plan.functions)f.verifiedReservedMemoryMB=f.memoryMB*f.maxInstances
 assert(!checkDeployment(plan,{}).blockers.some(x=>x.includes('最大独占配额')))
})
