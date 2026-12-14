// 导出云上体测数据到本地 JSON（供分析引擎处理）
//
// 用法：node tools/tcb-dump-reports.mjs
// 输出：E:\C++\.tmp\cloud-reports.json

import fs from 'node:fs'
import { createRequire } from 'node:module'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.env.TCB_ENV_ID || 'sports-project-dev-d0c0vbf2ec085'
const REGION = process.env.TCB_REGION || 'ap-shanghai'
const KEY_FILE = 'E:\\C++\\.tmp\\tc-key.json'
const OUT = 'E:\\C++\\.tmp\\cloud-reports.json'

function loadCred() {
  const j = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'))
  return { secretId: j.secretId || j.SecretId, secretKey: j.secretKey || j.SecretKey }
}

const tcb = new tencentcloud.tcb.v20180608.Client({
  credential: loadCred(),
  region: REGION,
  profile: { httpProfile: { endpoint: 'tcb.tencentcloudapi.com', reqTimeout: 60 } },
})

async function query(sql) {
  const r = await tcb.ExecutePGSql({ EnvId: ENV_ID, Sql: sql })
  const cols = r.Columns || []
  let rows = r.Rows || []
  const table = []
  if (rows.length && typeof rows[0] === 'string') {
    let ok = 0
    for (const x of rows) {
      try { const v = JSON.parse(x); if (Array.isArray(v)) { table.push(v); ok++; continue } } catch { }
      break
    }
    if (!ok) for (let i = 0; i < rows.length; i += cols.length) table.push(rows.slice(i, i + cols.length))
  } else {
    for (const row of rows) table.push(Array.isArray(row) ? row : [row])
  }
  return table.map(r => {
    const o = {}
    cols.forEach((c, i) => { o[c] = r[i] === undefined ? null : r[i] })
    return o
  })
}

async function main() {
  console.log('')
  console.log('════ 导出云上体测数据 ════')

  const students = await query(
    `select id, student_no, name, sex, college, class_name, college_year from fitness.students order by student_no`)
  console.log('  学生: ' + students.length)

  const batches = await query(
    `select id, name, test_date::text as test_date, published from fitness.result_batches order by test_date`)
  console.log('  批次: ' + batches.length)

  const reports = await query(
    `select id, student_id, batch_id, version, total_score, grade, standard_score, bonus_score
     from fitness.fitness_reports order by id`)
  console.log('  报告: ' + reports.length)

  const items = await query(
    `select report_id, item_code, unit, measured_value, status, score, review_score, review_bonus
     from fitness.report_items order by report_id, item_code`)
  console.log('  明细: ' + items.length)

  const doc = {
    exportedAt: new Date().toISOString(),
    students, batches, reports, items,
  }
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 1), 'utf8')
  console.log('')
  console.log('  √ ' + OUT + '  (' + (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB)')
  console.log('')
}

main().catch(e => { console.error('  致命错误:', e.message); process.exitCode = 2 })