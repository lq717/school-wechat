// Trusted scheduler entry; explicitly supplied server-side adapter, no cloud deployment here.
// node cloudfunctions/scripts/advice-worker.cjs <absolute-generator-module.cjs>
const path=require('node:path')
const {createPoolFromEnv}=require('../dist/.build/cloudfunctions/backend/config')
const {processAdviceJobs}=require('../dist/.build/cloudfunctions/backend/advice-worker')
async function main(){
 const modulePath=process.argv[2]
 if(!modulePath||!path.isAbsolute(modulePath))throw new Error('GENERATOR_ADAPTER_REQUIRED')
 const {generate}=require(modulePath)
 if(typeof generate!=='function')throw new Error('INVALID_GENERATOR_ADAPTER')
 const pool=createPoolFromEnv()
 try{console.log(JSON.stringify(await processAdviceJobs(pool,generate)))}finally{await pool.end()}
}
main().catch(()=>{console.error('建议任务执行失败，请检查服务端适配器、数据库及模型配置。');process.exitCode=1})
