// 把生成的 payload 写入云端 fitness.analysis_personal
//
// 用法：node tools/tcb-import-analysis.mjs
// 输入：E:\C++\.tmp\cloud-engine\payloads.json
//
// 用 dollar-quoting 避免 JSON 里的引号转义问题。
// 只写 analysis_personal 一张表，不动其他任何数据。

import fs from 'node:fs'
import { createRequire } from 'node:module'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.env.TCB_ENV_ID || 'sports-project-dev-d0c0vbf2ec085'
const REGION = process.env.TCB_REGION || 'ap-shanghai'
const KEY_FILE = 'E:\\C++\\.tmp\\tc-key.json'
const SRC = 'E:\\C++\\.tmp\\cloud-engine\\payloads.json'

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
  }
  return { cols, table, affected: r.AffectedRows }
}

async function main() {
  if (!fs.existsSync(SRC)) {
    console.log('  × 找不到 ' + SRC)
    console.log('    先跑 python tools/gen-cloud-analysis.py')
    process.exitCode = 2
    return
  }
  const payloads = JSON.parse(fs.readFileSync(SRC, 'utf8'))
  const ids = Object.keys(payloads)

  console.log('')
  console.log('════ 写入云端分析数据 ════')
  console.log('  环境: ' + ENV_ID)
  console.log('  待写: ' + ids.length + ' 条')
  console.log('')

  // 先确认报告都还在、且已发布
  const check = await sql(
    `select f.id, f.version, b.published
     from fitness.fitness_reports f join fitness.result_batches b on b.id=f.batch_id`)
  const info = new Map(check.table.map(r => [String(r[0]), { version: Number(r[1]), published: r[2] }]))

  let done = 0
  for (const id of ids) {
    const p = payloads[id]
    const target = info.get(id)
    if (!target) {
      console.log('  × ' + id.slice(0, 8) + ' 云端找不到这份报告，跳过')
      continue
    }
    if (!(target.published === true || target.published === 'true')) {
      console.log('  ⚠ ' + id.slice(0, 8) + ' 批次未发布，写了也查不到，跳过')
      continue
    }
    if (Number(p.sourceVersion) !== target.version) {
      console.log('  ⚠ ' + id.slice(0, 8) + ' 版本不符（payload ' + p.sourceVersion
        + ' vs 云端 ' + target.version + '），改成云端版本号')
      p.sourceVersion = target.version
    }

    const json = JSON.stringify(p)
    if (json.includes('$payload$')) {
      console.log('  × payload 里含分隔符，跳过 ' + id.slice(0, 8))
      continue
    }
    const stmt =
      `insert into fitness.analysis_personal (report_id, payload) values ('${id}', $payload$${json}$payload$::jsonb)
       on conflict (report_id) do update set payload = excluded.payload, imported_at = now()`

    try {
      const r = await sql(stmt)
      console.log('  √ ' + id.slice(0, 8) + '…  写入成功'
        + (r.affected !== undefined && r.affected !== null ? '  （影响 ' + r.affected + ' 行）' : ''))
      done++
    } catch (e) {
      console.log('  × ' + id.slice(0, 8) + '…  失败: '
        + ((e.code || '') + ' ' + (e.message || '')).slice(0, 200))
    }
  }

  // 校验
  console.log('')
  console.log('  ▍校验')
  const verify = await sql(
    `select count(*) as total,
            count(*) filter (where payload is not null) as with_payload
     from fitness.analysis_personal`)
  if (verify.table.length) {
    const [total, withPayload] = verify.table[0]
    console.log('    analysis_personal: ' + total + ' 行，其中有 payload 的 ' + withPayload + ' 行')
  }

  // 模拟后端 getPersonalAnalysis 的判定
  const sim = await sql(
    `select f.id, f.version, (p.payload->>'sourceVersion')::int as payload_version,
            b.published
     from fitness.fitness_reports f
     join fitness.result_batches b on b.id = f.batch_id
     left join fitness.analysis_personal p on p.report_id = f.id
     order by f.id`)
  console.log('')
  console.log('    ┌─ 后端能查到吗（sourceVersion 要等于 version 且已发布）')
  let okCount = 0
  for (const row of sim.table) {
    const [id, ver, pver, pub] = row
    const pass = pver !== null && pver !== undefined && Number(pver) === Number(ver)
      && (pub === true || pub === 'true')
    if (pass) okCount++
    console.log('    │ ' + (pass ? '√' : '×') + ' ' + String(id).slice(0, 8)
      + '  report.version=' + ver + '  payload.sourceVersion=' + pver + '  published=' + pub)
  }
  console.log('    └─ 可正常返回: ' + okCount + ' / ' + sim.table.length)

  console.log('')
  console.log('═'.repeat(56))
  console.log('  写入 ' + done + ' / ' + ids.length + ' 条')
  console.log('═'.repeat(56))
  process.exitCode = done === ids.length ? 0 : 1
}

main().catch(e => { console.error('  致命错误:', e.message); process.exitCode = 2 })