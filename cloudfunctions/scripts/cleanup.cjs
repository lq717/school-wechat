// 显式运维入口；与迁移相同，从环境读取连接，不创建云资源或定时器。
const {createPoolFromEnv}=require('../dist/.build/cloudfunctions/backend/config')
const {transaction}=require('../dist/.build/cloudfunctions/backend/sql')
const {cleanupExpired}=require('../dist/.build/cloudfunctions/backend/maintenance')
;(async()=>{
  const pool=createPoolFromEnv()
  try {
    const counts=await transaction(pool,c=>cleanupExpired(c,{limit:100}))
    console.log(JSON.stringify(counts))
  } finally {await pool.end()}
})().catch(()=>{console.error('清理失败，请核对连接、权限及迁移版本。');process.exitCode=1})
