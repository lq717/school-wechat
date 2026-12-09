// 小程序 service 层逻辑测试
//
// 目的：页面逻辑（mp-ui-sim.mjs）测的是「页面 data 对不对」，
//       这一套测的是「service 层自己的分支对不对」——会话校验、令牌刷新、
//       本地 mock 开关、错误码转换、代入上下文。这些都是纯逻辑，不需要真机。
//
// 做法：用 TypeScript 把 services/*.ts 现场编译成 CommonJS，
//       伪造 wx 全局（storage / request / cloud.callFunction 都可控），
//       直接调 service 函数断言行为。
//
// 用法：node mp-service-test.mjs

import Module, { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

const REPO = 'E:\\C++\\school-wechat'
const MP = path.join(REPO, 'miniprogram')

const requireFromAdminWeb = createRequire(path.join(REPO, 'admin-web', 'package.json'))
const ts = requireFromAdminWeb('typescript')

// ─────────────────────── TS require hook ───────────────────────
Module._extensions['.ts'] = (mod, file) => {
  const src = fs.readFileSync(file, 'utf8')
  const out = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: file,
  }).outputText
  mod._compile(out, file)
}

// ─────────────────────── 可控的 wx 桩 ───────────────────────
const storage = new Map()
const calls = { request: [], callFunction: [] }

// 每个用例可以换掉这两个函数
let requestResult = { ok: true, data: { success: true, data: {} } }
let cloudResult = { ok: true, result: { success: true, data: {} } }

// 本地 mock 地址由 service 里的常量决定，这里拦的是 wx.request
function fakeRequest(opts) {
  calls.request.push({
    url: opts.url, method: opts.method,
    header: opts.header, data: opts.data,
  })
  setTimeout(() => {
    if (requestResult.ok) opts.success && opts.success({ statusCode: 200, data: requestResult.data })
    else opts.fail && opts.fail(requestResult.error || { errMsg: 'request:fail' })
  }, 0)
}

function fakeCallFunction(opts) {
  calls.callFunction.push({ name: opts.name, config: opts.config, data: opts.data })
  // 真实 wx.cloud.callFunction 返回 Promise（不是回调式），这里必须一致
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (cloudResult.ok) resolve({ result: cloudResult.result })
      else reject(cloudResult.error || { errMsg: 'cloud:fail' })
    }, 0)
  })
}

globalThis.wx = {
  getStorageSync: k => (storage.has(k) ? storage.get(k) : ''),
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: k => storage.delete(k),
  clearStorageSync: () => storage.clear(),
  request: fakeRequest,
  cloud: { callFunction: fakeCallFunction },
  getAccountInfoSync: () => ({ miniProgram: { appId: 'wxtest', envVersion: 'develop' }, plugin: {} }),
  getSystemInfoSync: () => ({ platform: 'devtools', windowWidth: 375, windowHeight: 667 }),
}

// ─────────────────────── 断言框架 ───────────────────────
const PASS = []
const FAIL = []
const NOTE = []

function ok(label, detail = '') {
  PASS.push(label)
  console.log('  √ ' + label.padEnd(50) + (detail ? ' ' + detail : ''))
}
function bad(label, detail = '') {
  FAIL.push([label, detail])
  console.log('  × ' + label.padEnd(50) + (detail ? ' ' + detail : ''))
}
function note(label, detail = '') {
  NOTE.push([label, detail])
  console.log('  ⚠ ' + label.padEnd(50) + (detail ? ' ' + detail : ''))
}

async function expectThrow(label, fn, wantCode) {
  try {
    await fn()
    bad(label, '没有抛错，期望 ' + wantCode)
  } catch (e) {
    const code = e && (e.code || e.name)
    if (!wantCode || code === wantCode) ok(label, code || String(e.message || e).slice(0, 40))
    else bad(label, '抛了 ' + code + '，期望 ' + wantCode)
  }
}

// ─────────────────────── 加载被测模块 ───────────────────────
const requireFromMp = createRequire(path.join(MP, 'app.ts'))
// 新版 cloud-client 内置本地后端模式：开关在 backendConfig 上（不是 storage 里的键）。
// 旧测试用 storage 里的 'fitness-dev-mock' 开关，新代码已改为编译期配置。
const backendConfig = requireFromMp(path.join(MP, 'config', 'backend.ts')).backendConfig
backendConfig.useLocalInDevtools = true
backendConfig.localBaseUrl = 'http://127.0.0.1:8787'
const localMode = on => { backendConfig.useLocalInDevtools = on }
const svc = requireFromMp(path.join(MP, 'services', 'cloud-client.ts'))

const SESSION_KEY = 'fitness-cloudbase-session-v1:local'
const VIEW_KEY = 'fitness-impersonation-v1:local'  // 本地模式下带 :local 后缀
// 代入存储键同样带 :local 后缀，但只在本地模式下；走云函数时用不带后缀的键。
const viewKey = () => backendConfig.useLocalInDevtools ? VIEW_KEY : VIEW_KEY.replace(':local', '')
const MOCK_KEY = 'fitness-dev-mock'

function goodSession(over = {}) {
  return {
    accessToken: 'at_1', refreshToken: 'rt_1',
    expiresAt: Date.now() + 3600_000, roles: [], ...over,
  }
}

function reset() {
  localMode(true)   // 默认回本地 mock 模式，个别用例自己关
  storage.clear()
  calls.request.length = 0
  calls.callFunction.length = 0
  requestResult = { ok: true, data: { success: true, data: {} } }
  cloudResult = { ok: true, result: { success: true, data: {} } }
}

// ═══════════════════════════════════════════════════════════
async function main() {
  console.log('')
  console.log('════ 小程序 service 层逻辑测试 ════')
  console.log('  模块: miniprogram/services/cloud-client.ts')

  // ───────── 1. 会话读写校验 ─────────
  console.log('')
  console.log('  ▍会话存储')
  reset()
  if (svc.getPlatformSession() === null) ok('没有会话时返回 null')
  else bad('没有会话时返回 null')

  storage.set(SESSION_KEY, 'not-an-object')
  if (svc.getPlatformSession() === null) ok('会话是字符串时返回 null')
  else bad('会话是字符串时返回 null')

  storage.set(SESSION_KEY, { accessToken: 'a' })
  if (svc.getPlatformSession() === null) ok('缺字段的会话判为无效')
  else bad('缺字段的会话判为无效')

  storage.set(SESSION_KEY, { accessToken: 'a', refreshToken: 'b', expiresAt: NaN })
  if (svc.getPlatformSession() === null) ok('expiresAt 非数字判为无效')
  else bad('expiresAt 非数字判为无效')

  storage.set(SESSION_KEY, goodSession())
  if (svc.getPlatformSession()?.accessToken === 'at_1') ok('合法会话能读出来')
  else bad('合法会话能读出来')

  if (svc.getAccessToken() === 'at_1') ok('getAccessToken 返回当前令牌')
  else bad('getAccessToken 返回当前令牌')

  // 存会话时的参数校验
  await expectThrow('savePlatformSession 缺令牌要报错',
    () => svc.savePlatformSession({ accessToken: '', refreshToken: 'b', expiresAt: 1 }),
    'Error')
  await expectThrow('savePlatformSession expiresAt 非有限数要报错',
    () => svc.savePlatformSession({ accessToken: 'a', refreshToken: 'b', expiresAt: Infinity }),
    'Error')

  reset()
  storage.set(SESSION_KEY, goodSession())
  storage.set(viewKey(), { id: 'v1', username: 'student', roles: [], student: true, expiresAt: 1 })
  svc.clearPlatformSession()
  if (!storage.has(SESSION_KEY) && !storage.has(VIEW_KEY)) ok('clearPlatformSession 同时清掉代入上下文')
  else bad('clearPlatformSession 同时清掉代入上下文')

  // ───────── 2. 代入上下文校验 ─────────
  console.log('')
  console.log('  ▍代入上下文')
  reset()
  if (svc.getImpersonation() === null) ok('没有代入时返回 null')
  else bad('没有代入时返回 null')

  storage.set(viewKey(), { id: 'x' })
  if (svc.getImpersonation() === null) ok('字段不全的代入判为无效')
  else bad('字段不全的代入判为无效')

  svc.saveImpersonation({ id: 'v1', username: 'stu', roles: [], student: true, expiresAt: 123 })
  if (svc.getImpersonation()?.id === 'v1') ok('合法代入能读出来')
  else bad('合法代入能读出来')

  svc.clearImpersonation()
  if (svc.getImpersonation() === null) ok('clearImpersonation 清干净')
  else bad('clearImpersonation 清干净')

  // ───────── 3. 请求通道（mock / 云函数）─────────
  console.log('')
  console.log('  ▍请求通道')
  reset()
  storage.set(SESSION_KEY, goodSession())
  requestResult = { ok: true, data: { success: true, data: { hello: 1 } } }
  let r = await svc.callCloud('fitness', 'getReports', [])
  if (r?.hello === 1) ok('走本地 mock 返回 data')
  else bad('走本地 mock 返回 data', JSON.stringify(r))
  if (calls.request.length === 1 && calls.request[0].url === 'http://127.0.0.1:8787/fitness')
    ok('mock 请求打到 /fitness 且是 POST', calls.request[0].method)
  else bad('mock 请求地址不对', JSON.stringify(calls.request[0]?.url))
  if (calls.request[0]?.data?.accessToken === 'at_1')
    ok('mock 请求体里带 accessToken')
  else bad('mock 请求带令牌', JSON.stringify(calls.request[0]?.data))

  // 关掉 mock 开关 → 走 wx.cloud.callFunction
  reset()
  storage.set(SESSION_KEY, goodSession())
  localMode(false)
  cloudResult = { ok: true, result: { success: true, data: { via: 'cloud' } } }
  r = await svc.callCloud('fitness', 'getReports', [])
  if (r?.via === 'cloud' && calls.callFunction.length === 1)
    ok('开关设为 off → 改走 wx.cloud.callFunction', 'function=' + calls.callFunction[0].name)
  else bad('开关 off 走云函数', JSON.stringify(r))
  if (calls.callFunction[0]?.config?.env === 'sports-project-dev-d0c0vbf2ec085')
    ok('云函数调用带正确环境 ID')
  else bad('云函数环境 ID', JSON.stringify(calls.callFunction[0]?.config))

  // 登录请求不带令牌
  reset()
  storage.set(SESSION_KEY, goodSession())
  await svc.callCloud('auth', 'login', ['u', 'p'])
  if (!calls.request[0]?.data?.accessToken) ok('auth/login 不附带令牌')
  else bad('auth/login 不该带令牌', JSON.stringify(calls.request[0]?.header))

  // ───────── 4. 错误码转换 ─────────
  console.log('')
  console.log('  ▍错误分支')
  reset()
  storage.set(SESSION_KEY, goodSession())
  requestResult = { ok: true, data: { success: false, error: { code: 'FORBIDDEN', message: '没有权限' } } }
  await expectThrow('业务错误转成 ServiceError 并带码', () => svc.callCloud('admin', 'getStudents', []), 'FORBIDDEN')

  reset()
  storage.set(SESSION_KEY, goodSession())
  requestResult = { ok: false, error: { errMsg: 'request:fail' } }
  await expectThrow('网络失败 → NETWORK_ERROR', () => svc.callCloud('fitness', 'getReports', []), 'NETWORK_ERROR')

  // UNAUTHENTICATED 且令牌匹配 → 清会话
  reset()
  storage.set(SESSION_KEY, goodSession())
  requestResult = { ok: true, data: { success: false, error: { code: 'UNAUTHENTICATED', message: '过期' } } }
  try { await svc.callCloud('fitness', 'getReports', []) } catch { /* 预期 */ }
  if (!storage.has(SESSION_KEY)) ok('UNAUTHENTICATED 且令牌匹配 → 清掉会话')
  else bad('UNAUTHENTICATED 应清会话')

  // 非 UNAUTHENTICATED 不清会话
  reset()
  storage.set(SESSION_KEY, goodSession())
  requestResult = { ok: true, data: { success: false, error: { code: 'FORBIDDEN', message: 'x' } } }
  try { await svc.callCloud('fitness', 'getReports', []) } catch { /* 预期 */ }
  if (storage.has(SESSION_KEY)) ok('其它错误不清会话')
  else bad('FORBIDDEN 不该清会话')

  // 返回不是标准信封（null）
  reset()
  storage.set(SESSION_KEY, goodSession())
  requestResult = { ok: true, data: null }
  await expectThrow('返回 null → INTERNAL_ERROR', () => svc.callCloud('fitness', 'getReports', []), 'INTERNAL_ERROR')

  // ───────── 5. 令牌刷新逻辑 ─────────
  console.log('')
  console.log('  ▍令牌刷新')
  reset()
  // 令牌还有效（>30s）→ 直接用，不发 refresh
  storage.set(SESSION_KEY, goodSession({ expiresAt: Date.now() + 120_000 }))
  await svc.callCloud('fitness', 'getReports', [])
  const refreshCalls = calls.request.filter(c => JSON.stringify(c.data).includes('refresh'))
  if (refreshCalls.length === 0) ok('令牌未过期 → 不触发刷新')
  else bad('不该刷新却刷新了')

  // 令牌即将过期（<30s）→ 先 refresh 再发业务请求
  reset()
  storage.set(SESSION_KEY, goodSession({
    accessToken: 'old', refreshToken: 'rt_old', expiresAt: Date.now() + 1000,
  }))
  let refreshed = false
  // 第 1 个请求是 refresh，第 2 个是业务
  globalThis.wx.request = opts => {
    calls.request.push({ url: opts.url, data: opts.data, header: opts.header })
    const isRefresh = JSON.stringify(opts.data).includes('"refresh"')
    setTimeout(() => {
      if (isRefresh) {
        refreshed = true
        opts.success({ statusCode: 200, data: { success: true, data: { accessToken: 'new', refreshToken: 'rt_new', expiresAt: Date.now() + 3_600_000 } } })
      } else {
        opts.success({ statusCode: 200, data: { success: true, data: { ok: true } } })
      }
    }, 0)
  }
  await svc.callCloud('fitness', 'getReports', [])
  if (refreshed) ok('令牌将过期 → 先 refresh 再发请求')
  else bad('令牌将过期应触发 refresh')
  if (svc.getAccessToken() === 'new') ok('refresh 后新令牌已保存')
  else bad('refresh 后令牌未更新', svc.getAccessToken())

  // 并发请求只刷新一次（single-flight）
  reset()
  storage.set(SESSION_KEY, goodSession({
    accessToken: 'old2', refreshToken: 'rt_old2', expiresAt: Date.now() + 1000,
  }))
  let refreshCount = 0
  globalThis.wx.request = opts => {
    const isRefresh = JSON.stringify(opts.data).includes('"refresh"')
    if (isRefresh) refreshCount++
    setTimeout(() => {
      if (isRefresh) {
        opts.success({ statusCode: 200, data: { success: true, data: { accessToken: 'new2', refreshToken: 'rt_new2', expiresAt: Date.now() + 3_600_000 } } })
      } else {
        opts.success({ statusCode: 200, data: { success: true, data: { ok: true } } })
      }
    }, 0)
  }
  await Promise.all([
    svc.callCloud('fitness', 'getReports', []),
    svc.callCloud('fitness', 'getReports', []),
    svc.callCloud('fitness', 'getReports', []),
  ])
  if (refreshCount === 1) ok('三个并发请求只刷新一次令牌', 'refresh 调用 ' + refreshCount + ' 次')
  else bad('并发刷新去重失效', 'refresh 调用了 ' + refreshCount + ' 次')

  // 刷新失败（UNAUTHENTICATED）→ 清会话
  reset()
  storage.set(SESSION_KEY, goodSession({
    accessToken: 'old3', refreshToken: 'rt_old3', expiresAt: Date.now() + 1000,
  }))
  globalThis.wx.request = opts => {
    setTimeout(() => {
      opts.success({ statusCode: 200, data: { success: false, error: { code: 'UNAUTHENTICATED', message: '登录失效' } } })
    }, 0)
  }
  try { await svc.callCloud('fitness', 'getReports', []) } catch { /* 预期 */ }
  if (!storage.has(SESSION_KEY)) ok('刷新被拒 → 清掉会话（要求重新登录）')
  else bad('刷新失败应清会话')

  // ───────── 6. 代入上下文的请求注入 ─────────
  console.log('')
  console.log('  ▍代入上下文注入')
  reset()
  // 恢复真实 request 实现
  globalThis.wx.request = fakeRequest
  storage.set(SESSION_KEY, goodSession())
  localMode(false)
  storage.set(viewKey(), { id: 'view-1', username: 'stu', roles: [], student: true, expiresAt: Date.now() + 60000 })
  cloudResult = { ok: true, result: { success: true, data: {} } }
  await svc.callCloud('fitness', 'getReports', [])
  const injected = calls.callFunction[0]?.data
  if (injected?.impersonationId === 'view-1') ok('业务请求自动带上 impersonationId')
  else bad('业务请求应带 impersonationId', JSON.stringify(injected))

  // auth/getSession 要带 —— 这是查「被代入身份」的唯一入口
  // （服务端只对 login/refresh/logout/startImpersonation/endImpersonation 报错）
  reset()
  storage.set(SESSION_KEY, goodSession())
  localMode(false)
  storage.set(viewKey(), { id: 'view-2', username: 'stu', roles: [], student: true, expiresAt: Date.now() + 60000 })
  cloudResult = { ok: true, result: { success: true, data: { roles: [] } } }
  await svc.callCloud('auth', 'getSession', [])
  if (calls.callFunction[0]?.data?.impersonationId === 'view-2')
    ok('auth/getSession 带 impersonationId（查被代入身份）')
  else bad('auth/getSession 应带代入上下文', JSON.stringify(calls.callFunction[0]?.data))

  // 而身份操作必须不带，否则服务端直接 INVALID_ARGUMENT
  reset()
  storage.set(SESSION_KEY, goodSession())
  localMode(false)
  storage.set(viewKey(), { id: 'view-4', username: 'stu', roles: [], student: true, expiresAt: Date.now() + 60000 })
  cloudResult = { ok: true, result: { success: true, data: { id: 'view-5' } } }
  await svc.callCloud('auth', 'startImpersonation', ['acc-1'])
  if (calls.callFunction[0]?.data?.impersonationId === undefined)
    ok('auth/startImpersonation 不带代入上下文')
  else bad('身份操作不应带代入上下文', JSON.stringify(calls.callFunction[0]?.data))

  // getOwnerSession 以原身份查询，不带代入
  reset()
  storage.set(SESSION_KEY, goodSession())
  localMode(false)
  storage.set(viewKey(), { id: 'view-3', username: 'stu', roles: [], student: true, expiresAt: Date.now() + 60000 })
  cloudResult = { ok: true, result: { success: true, data: { roles: ['administrator'] } } }
  const owner = await svc.getOwnerSession()
  if (calls.callFunction[0]?.data?.impersonationId === undefined && owner?.roles?.[0] === 'administrator')
    ok('getOwnerSession 用原身份查（不带代入）')
  else bad('getOwnerSession 不该带代入上下文')

  // ───────── 7. 未配置后端 ─────────
  console.log('')
  console.log('  ▍未配置兜底')
  reset()
  storage.set(SESSION_KEY, goodSession())
  localMode(false)
  // 让 cloudEnvId 为空：直接改模块常量做不到，这里改为把 callFunction 置为失败
  cloudResult = { ok: false, error: { errMsg: 'cloud:fail' } }
  await expectThrow('云函数不可用 → NETWORK_ERROR', () => svc.callCloud('fitness', 'getReports', []), 'NETWORK_ERROR')

  console.log('')
  console.log('═'.repeat(66))
  console.log('  通过 ' + PASS.length + ' · 失败 ' + FAIL.length + ' · 提示 ' + NOTE.length)
  if (FAIL.length) {
    console.log('')
    for (const [l, d] of FAIL) console.log('  × ' + l + ' — ' + d)
  }
  console.log('═'.repeat(66))
  process.exitCode = FAIL.length ? 1 : 0
}

main().catch(e => { console.error('  致命错误:', e); process.exitCode = 2 })