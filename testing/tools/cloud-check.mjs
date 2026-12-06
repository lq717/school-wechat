// 后端连通性检查：可以查本地 mock，也可以查云上真实地址。
//
// 用法：
//   node tools/cloud-check.mjs                        # 默认查本地 mock
//   node tools/cloud-check.mjs https://xxx.tcloudbaseapp.com
//
// 它按真实调用顺序探一遍，把所有失败原因翻译成人话：
//   · 域名解析不了 / TLS 握手失败 / 连不上
//   · 网关返回 404（路径不对，或没配 HTTP 访问服务）
//   · 返回 BACKEND_NOT_CONFIGURED（云函数没配环境变量）
//   · 登录失败（账号不存在 / 数据库没数据 / 数据库连不上）
//   · 某个接口 500（大概率是 DATABASE_URL 不通）

const URL_ARG = process.argv[2] || 'http://127.0.0.1:8787'
const BASE = URL_ARG.replace(/\/$/, '')
const ACCOUNT = process.env.CHECK_ACCOUNT || 'admin'
const PASSWORD = process.env.CHECK_PASSWORD || 'admin123'

const PASS = []
const FAIL = []
const NOTE = []

const ok = (l, d = '') => { PASS.push(l); console.log('  √ ' + l + (d ? '  — ' + d : '')) }
const bad = (l, d = '') => { FAIL.push([l, d]); console.log('  × ' + l + (d ? '  — ' + d : '')) }
const note = (l, d = '') => { NOTE.push([l, d]); console.log('  ⚠ ' + l + (d ? '  — ' + d : '')) }

async function req(path, body, token, timeout = 15000) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { json = { _raw: text.slice(0, 300) } }
  return { status: res.status, json }
}

const ERROR_HINT = {
  BACKEND_NOT_CONFIGURED: '云函数没配环境变量（DATABASE_URL / CREDENTIAL_KEY / SCHOOL_SCOPE 等）',
  UNAUTHENTICATED: '账号不存在或密码错（也可能是数据库里没有账号数据）',
  INTERNAL_ERROR: '服务端内部错误，多半是 DATABASE_URL 指不到数据库',
  NOT_IMPLEMENTED: '云函数版本比本地代码旧，没有这个 action',
}

function hint(code) {
  return ERROR_HINT[code] || ''
}

async function main() {
  console.log('')
  console.log('════ 后端连通性检查 ════')
  console.log('  地址: ' + BASE)
  console.log('  账号: ' + ACCOUNT)
  console.log('')

  // ① 网络层
  console.log('  ▍网络层')
  let host = ''
  try {
    const u = new URL(BASE)
    host = u.hostname
    ok('地址格式合法', u.protocol + '//' + host)
    if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(host)) {
      note('非 HTTPS 且不是本地地址', '线上要求 HTTPS，否则 admin-web 会拒绝')
    }
  } catch {
    bad('地址格式', '不是一个合法 URL: ' + BASE)
    return
  }

  if (!['127.0.0.1', 'localhost'].includes(host)) {
    try {
      const r = await fetch(BASE, { method: 'GET', signal: AbortSignal.timeout(12000) })
      ok('能连上', 'HTTP ' + r.status)
    } catch (e) {
      bad('能连上', e.message)
      console.log('')
      console.log('  网络不通就没法往下测。常见原因：')
      console.log('    · 域名写错 / 没配 HTTP 访问服务')
      console.log('    · 云函数没部署到这个环境')
      console.log('    · IP 白名单')
      return
    }
  } else {
    ok('本地地址', '跳过网络检查')
  }

  // ② 协议层：是不是标准信封
  console.log('')
  console.log('  ▍协议层（信封格式）')
  let login
  try {
    login = await req('/auth', { action: 'login', args: [ACCOUNT, PASSWORD] })
  } catch (e) {
    bad('调 /auth', e.message)
    return
  }

  if (login.status !== 200) {
    note('HTTP 不是 200', '返回 ' + login.status + '（真实后端约定恒为 200）')
  }
  if (!login.json || typeof login.json !== 'object' || login.json.success === undefined) {
    bad('返回标准信封', '拿到的是: ' + JSON.stringify(login.json).slice(0, 160))
    console.log('')
    console.log('  说明这个地址不是云函数 HTTP 入口，或者路径不对。')
    return
  }
  ok('返回标准信封', 'success=' + login.json.success)

  // ③ 登录
  console.log('')
  console.log('  ▍登录')
  if (login.json.success) {
    const s = login.json.data || {}
    ok('登录成功', 'roles=' + (s.roles || []).join(','))
    const token = s.accessToken
    if (!token) {
      bad('拿到 accessToken', '返回里没有')
      return
    }

    // ④ 关键接口抽测
    console.log('')
    console.log('  ▍关键接口')
    const probe = async (group, action, args, label) => {
      try {
        const r = await req('/' + group, { action, args }, token, 20000)
        if (r.json && r.json.success) {
          const d = r.json.data
          const brief = Array.isArray(d) ? d.length + ' 条'
            : d && typeof d === 'object' ? Object.keys(d).length + ' 个字段'
            : String(d)
          ok(label, brief)
        } else {
          const code = (r.json && r.json.error && r.json.error.code) || 'HTTP ' + r.status
          const msg = (r.json && r.json.error && r.json.error.message) || ''
          bad(label, code + (msg ? ' / ' + msg : '') + (hint(code) ? ' → ' + hint(code) : ''))
        }
      } catch (e) {
        bad(label, e.message)
      }
    }

    await probe('auth', 'getSession', [], 'auth/getSession')
    await probe('admin', 'getSessions', [], 'admin/getSessions（读数据库）')
    await probe('admin', 'getStudents', [], 'admin/getStudents（读数据库）')
    await probe('admin', 'getResultBatches', [], 'admin/getResultBatches（读成绩）')

    // 分析链路
    try {
      const r = await req('/fitness', { action: 'getReports', args: [] }, token, 20000)
      if (r.json && r.json.success) {
        ok('fitness/getReports', (r.json.data || []).length + ' 份（当前账号绑定的学生）')
      } else {
        const code = (r.json && r.json.error && r.json.error.code) || '?'
        note('fitness/getReports', code + '（这个账号可能没绑定学生，属正常）')
      }
    } catch (e) {
      bad('fitness/getReports', e.message)
    }
  } else {
    const code = (login.json.error && login.json.error.code) || '?'
    const msg = (login.json.error && login.json.error.message) || ''
    bad('登录', code + (msg ? ' / ' + msg : ''))
    if (code === 'UNAUTHENTICATED') {
      console.log('')
      console.log('  能连上服务、但登录被拒。逐层排查：')
      console.log('    ① 这个账号在云上数据库里存在吗（本地 mock 才有 admin/admin123）')
      console.log('    ② 数据库连得上吗（DATABASE_URL）')
      console.log('    ③ 数据库里有迁移建的表吗')
    }
    if (hint(code)) console.log('  提示: ' + hint(code))
  }

  // 汇总
  console.log('')
  console.log('═'.repeat(62))
  console.log('  通过 ' + PASS.length + ' · 失败 ' + FAIL.length + ' · 提示 ' + NOTE.length)
  if (FAIL.length) {
    console.log('')
    for (const [l, m] of FAIL) console.log('  × ' + l + ' — ' + m)
  }
  console.log('═'.repeat(62))
  process.exitCode = FAIL.length ? 1 : 0
}

main().catch(e => {
  console.error('  致命错误:', e.message)
  process.exitCode = 2
})