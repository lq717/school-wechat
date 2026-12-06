// 腾讯云环境探测：用子账号 API 密钥查 CloudBase 环境、云函数、HTTP 访问、数据库。
//
// 密钥来源（按优先级）：
//   ① 环境变量 TENCENTCLOUD_SECRETID / TENCENTCLOUD_SECRETKEY
//   ② 文件 E:\C++\.tmp\tc-key.json   {"secretId":"...","secretKey":"..."}
//   ③ 文件 E:\C++\.tmp\tc-key.txt    第一行 SecretId，第二行 SecretKey
//
// 用法：node tools/tcb-probe.mjs [envId]
//
// 只读操作，不会改动云端任何东西。

import fs from 'node:fs'
import { createRequire } from 'node:module'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.argv[2] || 'sports-project-dev-d0c0vbf2ec085'
const KEY_FILE_JSON = 'E:\\C++\\.tmp\\tc-key.json'
const KEY_FILE_TXT = 'E:\\C++\\.tmp\\tc-key.txt'

const PASS = []
const FAIL = []
const WARN = []
const INFO = []

const ok = (l, d = '') => { PASS.push(l); console.log('  √ ' + l + (d ? '  — ' + d : '')) }
const bad = (l, d = '') => { FAIL.push([l, d]); console.log('  × ' + l + (d ? '  — ' + d : '')) }
const warn = (l, d = '') => { WARN.push([l, d]); console.log('  ⚠ ' + l + (d ? '  — ' + d : '')) }
const info = (l, d = '') => { INFO.push([l, d]); console.log('  · ' + l + (d ? '  — ' + d : '')) }

function loadCredentials() {
  const id = process.env.TENCENTCLOUD_SECRETID
  const key = process.env.TENCENTCLOUD_SECRETKEY
  if (id && key) return { secretId: id, secretKey: key, from: '环境变量' }

  if (fs.existsSync(KEY_FILE_JSON)) {
    try {
      const j = JSON.parse(fs.readFileSync(KEY_FILE_JSON, 'utf8'))
      const sid = j.secretId || j.SecretId || j.secret_id
      const skey = j.secretKey || j.SecretKey || j.secret_key
      if (sid && skey) return { secretId: sid, secretKey: skey, from: KEY_FILE_JSON }
    } catch (e) {
      bad('读 ' + KEY_FILE_JSON, e.message)
    }
  }

  if (fs.existsSync(KEY_FILE_TXT)) {
    const lines = fs.readFileSync(KEY_FILE_TXT, 'utf8')
      .split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    if (lines.length >= 2) return { secretId: lines[0], secretKey: lines[1], from: KEY_FILE_TXT }
  }

  return null
}

function clientOf(service, version, region) {
  const mod = tencentcloud[service]
  if (!mod) throw new Error('SDK 里没有 ' + service + ' 服务')
  const Client = mod[version].Client
  return new Client({
    credential: { secretId: CRED.secretId, secretKey: CRED.secretKey },
    region: region || '',
    profile: { httpProfile: { endpoint: service + '.tencentcloudapi.com', reqTimeout: 20 } },
  })
}

let CRED = null

async function tryCall(label, fn) {
  try {
    return await fn()
  } catch (e) {
    const code = e && (e.code || e.requestId ? e.code : '')
    const msg = (e && (e.message || e.msg)) || String(e)
    const short = String(msg).split('\n')[0].slice(0, 150)
    bad(label, (code ? code + ': ' : '') + short)
    return null
  }
}

async function main() {
  console.log('')
  console.log('════ 腾讯云环境探测 ════')
  console.log('  环境: ' + ENV_ID)
  console.log('')

  CRED = loadCredentials()
  if (!CRED) {
    console.log('  × 没有找到 API 密钥')
    console.log('')
    console.log('  请二选一放到本机（别贴在聊天里）：')
    console.log('    ① 环境变量 TENCENTCLOUD_SECRETID / TENCENTCLOUD_SECRETKEY')
    console.log('    ② 文件 ' + KEY_FILE_JSON)
    console.log('        内容：{"secretId":"AKID...","secretKey":"..."}')
    console.log('    ③ 文件 ' + KEY_FILE_TXT)
    console.log('        第一行 SecretId，第二行 SecretKey')
    console.log('')
    console.log('  密钥在腾讯云控制台 → 访问管理 → 用户 → 你的子用户 → API 密钥 → 新建密钥')
    process.exitCode = 2
    return
  }
  ok('密钥已加载', '来源: ' + CRED.from + '（' + CRED.secretId.slice(0, 8) + '…）')

  // ───────── ① 环境 ─────────
  console.log('')
  console.log('  ▍环境')
  const tcb = clientOf('tcb', 'v20180608', 'ap-shanghai')
  const envs = await tryCall('tcb/DescribeEnvs', () =>
    tcb.DescribeEnvs({ Limit: 100, Offset: 0 }))
  if (envs) {
    const list = envs.EnvList || envs.EnvInfoList || []
    ok('DescribeEnvs', list.length + ' 个环境')
    for (const e of list) {
      const id = e.EnvId || e.envId
      const mark = id === ENV_ID ? '  ← 目标' : ''
      info(id + '  ' + (e.Alias || e.alias || '') + '  ' + (e.Status || e.status || '') + mark)
      if (id === ENV_ID) CRED.region = e.Region || e.region || 'ap-shanghai'
    }
    const target = list.find(e => (e.EnvId || e.envId) === ENV_ID)
    if (target) ok('目标环境存在', ENV_ID)
    else bad('目标环境存在', '账号下没看到 ' + ENV_ID)
  }

  const region = CRED.region || 'ap-shanghai'

  // ───────── ② HTTP 访问服务 ─────────
  console.log('')
  console.log('  ▍HTTP 访问服务')
  const routes = await tryCall('tcb/DescribeHTTPServiceRoute', () =>
    tcb.DescribeHTTPServiceRoute({ EnvId: ENV_ID, Limit: 100, Offset: 0 }))
  if (routes) {
    const domains = routes.DomainList || routes.Domains || []
    const list = routes.RouteList || routes.Routes || routes.List || []
    if (domains.length) {
      ok('已配置域名', domains.map(d => d.Domain || d.domain || d).join(', '))
    } else {
      info('域名列表为空（可能没配自定义域名，但默认域名能用）')
    }
    if (list.length) {
      ok('路由 ' + list.length + ' 条')
      for (const r of list.slice(0, 12)) {
        const p = r.Path || r.path || r.Route || ''
        const cfg = r.FunctionName || r.functionName || r.ResourcePath || r.Type || ''
        info(String(p) + '  →  ' + String(cfg))
      }
    } else {
      info('没读到路由明细')
    }
  }

  // ───────── ③ 云函数 ─────────
  console.log('')
  console.log('  ▍云函数')
  const fns = await tryCall('tcb/ListFunctions', () =>
    tcb.ListFunctions({ EnvId: ENV_ID, Limit: 100, Offset: 0 }))
  if (fns) {
    const list = fns.Functions || fns.FunctionList || []
    ok('ListFunctions', list.length + ' 个云函数')
    for (const f of list) {
      const name = f.FunctionName || f.name
      const runtime = f.Runtime || f.runtime || ''
      const upd = f.ModTime || f.UpdateTime || f.modTime || ''
      info(name + '  ' + runtime + '  ' + upd)
    }
    CRED.functions = list.map(f => f.FunctionName || f.name)
  }

  // ───────── ④ 函数详情（环境变量）─────────
  if (CRED.functions && CRED.functions.length) {
    console.log('')
    console.log('  ▍函数配置（看是否配了数据库连接）')
    for (const name of CRED.functions.slice(0, 6)) {
      const detail = await tryCall('tcb/GetFunction ' + name, () =>
        tcb.GetFunction({ EnvId: ENV_ID, FunctionName: name }))
      if (!detail) continue
      // SDK 可能把 Variables 返回成数组 [{Key,Value}] 或字典
      let env = (detail.Environment && detail.Environment.Variables) || {}
      if (Array.isArray(env)) {
        const obj = {}
        for (const it of env) {
          if (it && it.Key !== undefined) obj[it.Key] = it.Value
        }
        env = obj
      }
      const keys = Object.keys(env)
      if (keys.length) {
        ok(name + ' 有 ' + keys.length + ' 个环境变量', keys.join(', '))
        // 只提示关键项是否存在，不打印值
        for (const k of ['DATABASE_URL', 'SCHOOL_SCOPE', 'CREDENTIAL_KEY', 'TCB_ENV']) {
          if (env[k]) {
            const v = String(env[k])
            if (k === 'DATABASE_URL') {
              // 打码：只留协议和主机名
              const m = v.match(/^(\w+):\/\/(?:([^:@]+)(?::[^@]*)?@)?([^/:]+)/)
              info('   ' + k + ' = ' + (m ? m[1] + '://' + (m[2] ? m[2] + '@' : '') + m[3] : '（存在）'))
              CRED.databaseUrl = v
            } else {
              info('   ' + k + ' = ' + (k === 'CREDENTIAL_KEY' ? '（已配置，不显示）' : v))
            }
          } else {
            warn('   ' + name + ' 缺 ' + k)
          }
        }
      } else {
        warn(name + ' 没读到环境变量（可能权限不足，或者确实没配）')
      }
    }
  }

  // ───────── ⑤ 数据库 ─────────
  console.log('')
  console.log('  ▍数据库')
  const tables = await tryCall('tcb/DescribeTables', () =>
    tcb.DescribeTables({ EnvId: ENV_ID, MgoLimit: 100 }))
  if (tables) {
    const tl = tables.TableList || tables.Tables || []
    info('DescribeTables 返回 ' + (Array.isArray(tl) ? tl.length : '?') + ' 项')
  }

  // ───────── 汇总 ─────────
  console.log('')
  console.log('═'.repeat(64))
  console.log('  通过 ' + PASS.length + ' · 失败 ' + FAIL.length + ' · 提示 ' + WARN.length)
  if (FAIL.length) {
    console.log('')
    console.log('  失败的调用（多数是权限不足，子账号需要 TCB 读权限）：')
    for (const [l, m] of FAIL) console.log('    × ' + l + ' — ' + m)
  }
  console.log('═'.repeat(64))

  // 结论
  console.log('')
  if (CRED.databaseUrl) {
    console.log('  ★ 拿到了 DATABASE_URL —— 可以直接连数据库建管理员账号')
  } else if (PASS.length >= 3) {
    console.log('  ★ 环境可读。下一步：把读到的信息汇总，看能不能建账号')
  }
  console.log('')
  process.exitCode = FAIL.length && PASS.length === 0 ? 1 : 0
}

main().catch(e => {
  console.error('  致命错误:', e.message)
  process.exitCode = 2
})