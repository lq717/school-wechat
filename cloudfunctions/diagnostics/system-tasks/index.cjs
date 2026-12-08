// 私有定时入口：不创建HTTP路由，不接受客户端SQL或业务身份。
const {createPoolFromEnv}=require('./_compiled/cloudfunctions/backend/config')
const {runSystemTasks}=require('./_compiled/cloudfunctions/backend/system-scheduler')
const crypto=require('node:crypto')
exports.main=async(event)=>{
 let payload=event
 if(typeof event?.Message==='string'){try{payload=JSON.parse(event.Message)}catch{return{success:false,code:'FORBIDDEN'}}}
 const key=process.env.SYSTEM_TASK_INVOKE_TOKEN,supplied=payload?.serviceToken
 if(typeof key!=='string'||!(/^[a-f0-9]{64}$/).test(key)||typeof supplied!=='string'||!(/^[a-f0-9]{64}$/).test(supplied)||!crypto.timingSafeEqual(Buffer.from(key),Buffer.from(supplied)))return{success:false,code:'FORBIDDEN'}
 if(process.env.RUN_SYSTEM_TASKS!=='enabled')return {success:false,code:'SCHEDULER_DISABLED'}
 if(process.env.NODE_ENV!=='production'||process.env.TCB_ENV!=='sports-project-dev-d0c0vbf2ec085'||process.env.SCHOOL_SCOPE!=='LSNU')return {success:false,code:'SCHEDULER_TARGET_REJECTED'}
 const started=Date.now(),pool=createPoolFromEnv()
 try{const result=await runSystemTasks(pool,'LSNU');return{success:true,...result,durationMs:Date.now()-started}}
 catch(e){return{success:false,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:'SYSTEM_TASK_FAILED',durationMs:Date.now()-started}}
 finally{await pool.end()}
}
