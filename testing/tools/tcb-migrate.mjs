// 在云数据库执行迁移 SQL 文件
//
// 用法：node tools/tcb-migrate.mjs 0009_analysis_personal
//        node tools/tcb-migrate.mjs 0008_exempt_application
//        node tools/tcb-migrate.mjs --status

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.env.TCB_ENV_ID || 'sports-project-dev-d0c0vbf2ec085'
const REGION = process.env.TCB_REGION || 'ap-shanghai'
const KEY_FILE = 'E:\\C++\\.tmp\\tc-key.json'
const MIG_DIR = 'E:\\C++\\school-wechat\\database\\migrations'

function loadCred() {
  const j = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'))
  return { secretId: j.secretId || j.SecretId, secretKey: j.secretKey || j.SecretKey }
}

const tcb = new tencentcloud.tcb.v20180608.Client({
  credential: loadCred(),
  region: REGION,
  profile: { httpProfile: { endpoint: 'tcb.tencentcloudapi.com', reqTimeout: 120 } },
})

async function sql(s) {
  const r = await tcb.ExecutePGSql({ EnvId: ENV_ID, Sql: s })
  let rows = r.Rows || []
  const table = []
  if (rows.length && typeof rows[0] === 'string') {
    let ok = 0
    for (const x of rows) {
      try { const v = JSON.parse(x); if (Array.isArray(v)) { table.push(v); ok++; continue } } catch { }
      break
    }
    if (!ok) {
      const cols = (r.Columns || []).length || 1
      for (let i = 0; i < rows.length; i += cols) table.push(rows.slice(i, i + cols))
    }
  }
  return { cols: r.Columns || [], table, affected: r.AffectedRows }
}

async function status() {
  console.log('')
  console.log('════ 云端迁移状态 ════')
  const r = await sql('select version from fitness.schema_migrations order by version')
  const applied = new Set(r.table.map(x => x[0]))
  const files = fs.readdirSync(MIG_DIR).filter(f => f.endsWith('.sql')).sort()
  for (const f of files) {
    const v = f.replace(/\.sql$/, '')
    console.log('  ' + (applied.has(v) ? '√ 已应用' : '× 未应用') + '  ' + v)
  }
  console.log('')
  console.log('  已应用 ' + applied.size + ' / ' + files.length)
}

async function run(name) {
  const file = path.join(MIG_DIR, name.endsWith('.sql') ? name : name + '.sql')
  if (!fs.existsSync(file)) {
    console.log('  × 找不到迁移文件: ' + file)
    process.exitCode = 2
    return
  }
  const body = fs.readFileSync(file, 'utf8')
  const version = path.basename(file, '.sql')

  console.log('')
  console.log('════ 执行迁移 ════')
  console.log('  环境: ' + ENV_ID)
  console.log('  文件: ' + version + '  (' + (fs.statSync(file).size / 1024).toFixed(1) + ' KB)')
  console.log('')

  const t0 = Date.now()
  try {
    const r = await sql(body)
    console.log('  √ 执行成功（' + ((Date.now() - t0) / 1000).toFixed(1) + 's）'
      + (r.affected !== undefined && r.affected !== null ? '  影响 ' + r.affected + ' 行' : ''))
  } catch (e) {
    console.log('  × 执行失败: ' + ((e.code || '') + ' ' + (e.message || '')).slice(0, 400))
    process.exitCode = 1
    return
  }

  // 验证
  const check = await sql(`select version from fitness.schema_migrations where version='${version}'`)
  if (check.table.length) console.log('  √ 已记录到 schema_migrations')
  else console.log('  ⚠ schema_migrations 里没有这条记录（迁移文件可能自己没插）')
}

async function main() {
  const arg = process.argv[2]
  if (!arg || arg === '--status') return status()
  await run(arg)
  console.log('')
  await status()
}

main().catch(e => { console.error('  致命错误:', e.message); process.exitCode = 2 })