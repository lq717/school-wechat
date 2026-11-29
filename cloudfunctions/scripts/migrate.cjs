// 仅显式执行本脚本时迁移；云函数请求不会自动建表。
const fs = require('node:fs')
const path = require('node:path')
const {createPoolFromEnv} = require('../dist/.build/cloudfunctions/backend/config')
;(async () => {
  const pool = createPoolFromEnv(), client = await pool.connect()
  try {
    const files = fs.readdirSync(path.resolve(__dirname,'../../database/migrations')).filter(n=>/^\d+_.+\.sql$/.test(n)).sort()
      .map(name=>({name,sql:fs.readFileSync(path.resolve(__dirname,'../../database/migrations',name),'utf8')}))
    await require('./migration-runner.cjs').runMigrations(client,files,{adoptExisting:process.argv.includes('--adopt-existing')})
    console.log('迁移和校验和检查完成')
  } catch (error) { await client.query('ROLLBACK'); throw error }
  finally {
    client.release(); await pool.end()
  }
})().catch(() => { console.error('迁移失败，请核对数据库连接、权限及迁移版本。'); process.exitCode=1 })
