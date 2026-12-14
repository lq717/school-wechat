// 腾讯云 CloudBase 数据库 / 用户 操作
//
// 用法：
//   node tools/tcb-db.mjs users              查 CloudBase Auth 用户
//   node tools/tcb-db.mjs psql "SELECT ..."  在云数据库跑 SQL（只读请自觉）
//   node tools/tcb-db.mjs setup              准备环境变量（供其它脚本用）
//
// 密钥来源同 tcb-probe.mjs

import fs from 'node:fs'
import { createRequire } from 'node:module'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.env.TCB_ENV_ID || 'sports-project-dev-d0c0vbf2ec085'
const REGION = process.env.TCB_REGION || 'ap-shanghai'
const KEY_FILE = 'E:\\C++\\.tmp\\tc-key.json'

function loadCred() {
  if (process.env.TENCENTCLOUD_SECRETID && process.env.TENCENTCLOUD_SECRETKEY) {
    return { secretId: process.env.TENCENTCLOUD_SECRETID, secretKey: process.env.TENCENTCLOUD_SECRETKEY }
  }
  if (fs.existsSync(KEY_FILE)) {
    const j = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'))
    const sid = j.secretId || j.SecretId
    const skey = j.secretKey || j.SecretKey
    if (sid && skey) return { secretId: sid, secretKey: skey }
  }
  throw new Error('没有 API 密钥：设 TENCENTCLOUD_SECRETID/KEY，或放 ' + KEY_FILE)
}

const cred = loadCred()
const tcb = new tencentcloud.tcb.v20180608.Client({
  credential: cred,
  region: REGION,
  profile: { httpProfile: { endpoint: 'tcb.tencentcloudapi.com', reqTimeout: 30 } },
})


// ────────── 隐私脱敏 ──────────
// 云上是真实学生数据。默认把姓名/学号/电话/证件等列打码，
// 只在显式加 --raw 时才原样输出（本地排查用，别截图外传）。
// 精确列名匹配，避免 column_name / table_name 这类元数据被误伤
const SENSITIVE_EXACT = new Set([
  'name', 'student_name', 'real_name', 'full_name', 'nickname', 'nick_name',
  'student_no', 'studentno', 'student_number', 'sno',
  'phone', 'mobile', 'tel', 'telephone', 'email', 'mail',
  'id_card', 'idcard', 'id_number', 'id_no', 'cert_no', 'certificate_no',
  'address', 'home_address', 'birth', 'birthday', 'birth_date',
  '姓名', '学号', '电话', '手机', '邮箱', '身份证', '证件号', '住址', '出生日期',
])
// 这些是元数据列，即使含 name 也照常显示
const META_OK = new Set([
  'column_name', 'table_name', 'schema_name', 'function_name', 'role_name',
  'index_name', 'constraint_name', 'trigger_name', 'view_name', 'type_name',
  'file_name', 'class_name', 'college_name', 'item_name', 'batch_name',
])
const RAW = process.argv.includes('--raw')

function isSensitive(col) {
  const c = String(col).toLowerCase().trim()
  if (META_OK.has(c)) return false
  if (SENSITIVE_EXACT.has(c)) return true
  // 兜底：以 _name 结尾且不在白名单里
  if (c.endsWith('_name') && !META_OK.has(c)) return true
  return false
}

function maskCell(col, val) {
  if (RAW) return val
  const v = String(val ?? '')
  if (!isSensitive(col)) return v
  if (!v) return v
  // 姓名留姓、学号留前 2 位，其余打码
  if (v.length <= 1) return '*'
  if (v.length <= 3) return v[0] + '**'
  return v.slice(0, 2) + '*'.repeat(Math.min(6, v.length - 2))
}

async function call(label, fn) {
  try {
    return await fn()
  } catch (e) {
    console.log('  × ' + label + ': ' + ((e.code || '') + ' ' + (e.message || '')).slice(0, 200))
    return null
  }
}

// ─────────── users ───────────
async function showUsers() {
  console.log('')
  console.log('════ CloudBase Auth 用户 ════')
  const r = await call('DescribeUserList', () => tcb.DescribeUserList({ EnvId: ENV_ID, PageNo: 1, PageSize: 50 }))
  if (!r) return
  const d = r.Data || {}
  const list = d.UserList || d.Users || d.List || d.Data || []
  const total = d.Total ?? d.TotalCount ?? list.length
  console.log('  共 ' + total + ' 个用户')
  if (!list.length) {
    console.log('  （没有用户）')
    return
  }
  for (const u of list) {
    console.log('  ──')
    for (const k of ['Uid', 'uid', 'Name', 'name', 'Username', 'username',
      'NickName', 'nickName', 'Type', 'type', 'UserStatus', 'Status', 'status',
      'Phone', 'Email', 'CreateTime', 'CreatedAt']) {
      if (u[k] !== undefined && u[k] !== null && u[k] !== '') {
        console.log('     ' + k.padEnd(12) + ' ' + String(u[k]).slice(0, 60))
      }
    }
  }
}

// ─────────── psql ───────────
async function psql(sql) {
  const r = await call('ExecutePGSql', () => tcb.ExecutePGSql({ EnvId: ENV_ID, Sql: sql }))
  if (!r) return null
  const cols = r.Columns || []
  const rows = r.Rows || []
  if (r.AffectedRows !== undefined && r.AffectedRows !== null) {
    console.log('  影响行数: ' + r.AffectedRows)
  }
  if (!cols.length) {
    console.log('  （无返回列）')
    return r
  }
  // Rows 的格式有三种可能：
  //   ① 每个元素是一个 JSON 数组字符串  ["a","b"]  ← CloudBase 实际返回这个
  //   ② 每个元素就是一个单元格值（一维扁平）
  //   ③ 每个元素是数组
  const table = []
  if (rows.length && typeof rows[0] === 'string') {
    let parsed = 0
    for (const r of rows) {
      try {
        const v = JSON.parse(r)
        if (Array.isArray(v)) { table.push(v); parsed++; continue }
      } catch { /* 不是 JSON，按扁平处理 */ }
      break
    }
    if (parsed === 0) {
      // 扁平：每 cols.length 个元素是一行
      for (let i = 0; i < rows.length; i += cols.length) {
        table.push(rows.slice(i, i + cols.length))
      }
    }
  } else {
    for (const row of rows) table.push(Array.isArray(row) ? row : [row])
  }

  // 简单表格输出
  const widths = cols.map((c, i) => Math.max(String(c).length, ...table.map(r => String(r[i] ?? '').length)))
  const line = (l, m, rr) => l + widths.map(w => m.repeat(w + 2)).join('+') + rr
  console.log('  ' + line('+', '-', '+'))
  const maskedCols = cols.filter(c => isSensitive(c))
  console.log('  | ' + cols.map((c, i) => String(c).padEnd(widths[i])).join(' | ') + ' |')
  console.log('  ' + line('+', '-', '+'))
  if (maskedCols.length && !RAW) {
    console.log('  （已脱敏列: ' + maskedCols.join(', ') + '  — 这是真实学生数据，别外传）')
  }
  for (const row of table) {
    console.log('  | ' + cols.map((c, i) => {
      let v = String(maskCell(c, row[i]) ?? '')
      if (v.length > 60) v = v.slice(0, 57) + '...'
      v = v.replace(/\s+/g, ' ')
      return v.padEnd(widths[i])
    }).join(' | ') + ' |')
  }
  console.log('  ' + line('+', '-', '+'))
  console.log('  ' + table.length + ' 行')
  return r
}

// ─────────── setup（读出环境变量备用）───────────
async function setup() {
  console.log('')
  console.log('════ 拉取云函数环境变量 ════')
  const names = ['auth', 'admin', 'fitness']
  const out = {}
  for (const n of names) {
    const d = await call('GetFunction ' + n, () => tcb.GetFunction({ EnvId: ENV_ID, FunctionName: n }))
    if (!d) continue
    let vars = (d.Environment && d.Environment.Variables) || {}
    if (Array.isArray(vars)) {
      const o = {}
      for (const it of vars) if (it && it.Key) o[it.Key] = it.Value
      vars = o
    }
    Object.assign(out, vars)
    console.log('  √ ' + n + ' 读到 ' + Object.keys(vars).length + ' 个变量')
  }
  const keep = ['DATABASE_URL', 'SCHOOL_SCOPE', 'TCB_ENV', 'TCB_REGION', 'WECHAT_APP_ID',
    'CLOUDBASE_AUTH_BASE_URL', 'CLOUDBASE_AUTH_CLIENT_ID', 'CREDENTIAL_KEY',
    'TENCENTCLOUD_SECRETID', 'TENCENTCLOUD_SECRETKEY']
  // 不把密钥写盘：只把非敏感配置存到内存/打印
  const picked = {}
  const SECRET_KEYS = ['CREDENTIAL_KEY', 'TENCENTCLOUD_SECRETID', 'TENCENTCLOUD_SECRETKEY', 'DATABASE_URL']
  for (const k of keep) if (out[k]) picked[k] = out[k]
  console.log('')
  console.log('  （敏感项不写盘、不打印）')
  for (const k of Object.keys(picked)) {
    const v = String(picked[k])
    const show = k === 'CREDENTIAL_KEY' ? '（已隐藏）'
      : k === 'DATABASE_URL' ? '(已配置，隐藏)'
        : k.startsWith('TENCENTCLOUD_SECRET') ? '（已隐藏）' : v
    console.log('    ' + k.padEnd(26) + show)
  }
}

// ─────────── 主 ───────────
async function main() {
  const cmd = process.argv[2]
  console.log('')
  console.log('════ 腾讯云 CloudBase ════')
  console.log('  环境: ' + ENV_ID + '  区域: ' + REGION)

  if (cmd === 'users') {
    await showUsers()
  } else if (cmd === 'psql') {
    const sql = process.argv.slice(3).join(' ')
    if (!sql) {
      console.log('  用法: node tools/tcb-db.mjs psql "SELECT ..."')
      process.exitCode = 2
      return
    }
    console.log('  SQL: ' + sql.slice(0, 160))
    console.log('')
    await psql(sql)
  } else if (cmd === 'setup') {
    await setup()
  } else {
    console.log('')
    console.log('  用法：')
    console.log('    node tools/tcb-db.mjs users              查 CloudBase Auth 用户')
    console.log('    node tools/tcb-db.mjs psql "SELECT ..."  跑 SQL')
    console.log('    node tools/tcb-db.mjs setup              拉环境变量到 .tmp/cloud-env.json')
  }
  console.log('')
}

main().catch(e => { console.error('  致命错误:', e.message); process.exitCode = 2 })