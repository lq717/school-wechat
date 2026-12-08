// Trusted scheduled process: node cloudfunctions/scripts/system-worker.cjs
const {createPoolFromEnv}=require('../dist/.build/cloudfunctions/backend/config')
const {runSystemTasks}=require('../dist/.build/cloudfunctions/backend/system-scheduler')
;(async()=>{if(!process.env.SCHOOL_SCOPE)throw Error('MISSING_SCOPE');const pool=createPoolFromEnv();try{console.log(JSON.stringify(await runSystemTasks(pool,process.env.SCHOOL_SCOPE)))}finally{await pool.end()}})().catch(()=>{console.error('系统业务检查失败，请核对数据库迁移及服务端配置。');process.exitCode=1})
