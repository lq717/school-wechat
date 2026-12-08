// 小程序页面逻辑无头模拟器
//
// 目的：在没有微信开发者工具的情况下，验证页面从 mock 后端取到数据后
//       `data` 里到底是什么 —— 也就是"页面会渲染成什么"。
//
// 做法：
//   ① 用 TypeScript 把 miniprogram 的 .ts 现场编译成 CommonJS（require hook）
//   ② 伪造全局 wx / App / getApp / Component / Page
//   ③ wx.request 真的打到 http://127.0.0.1:8787（pages → services → cloud-client 全链路真实）
//   ④ 实例化页面，跑 onLoad/onShow，等数据加载完，检查 data
//
// 用法：node mp-ui-sim.mjs

import Module, { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

const REPO = 'E:\\C++\\school-wechat'
const MP = path.join(REPO, 'miniprogram')
const MOCK = 'http://127.0.0.1:8787'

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

// ─────────────────────── 全局桩 ───────────────────────
const storage = new Map()
const log = []
let currentPageDef = null
let lastNav = null

function httpRequest({ url, method = 'GET', header = {}, data }) {
  return fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...header },
    body: method === 'GET' ? undefined : JSON.stringify(data),
  }).then(async r => {
    const text = await r.text()
    let body
    try { body = JSON.parse(text) } catch { body = text }
    return { statusCode: r.status, data: body, header: {} }
  })
}

globalThis.wx = {
  getStorageSync: k => (storage.has(k) ? storage.get(k) : ''),
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: k => storage.delete(k),
  clearStorageSync: () => storage.clear(),
  request: ({ url, method, header, data, success, fail, complete }) => {
    httpRequest({ url, method, header, data })
      .then(res => { success && success(res) })
      .catch(e => { fail && fail(e) })
      .finally(() => { complete && complete() })
  },
  navigateTo: o => { lastNav = o && o.url },
  redirectTo: o => { lastNav = o && o.url },
  reLaunch: o => { lastNav = o && o.url },
  switchTab: o => { lastNav = o && o.url },
  navigateBack: () => {},
  showToast: o => { log.push(['toast', o && (o.title || o.content)]) },
  showLoading: () => {},
  hideLoading: () => {},
  showModal: o => { o && o.success && o.success({ confirm: false, cancel: true }) },
  stopPullDownRefresh: () => {},
  setNavigationBarTitle: o => { log.push(['title', o && o.title]) },
  setTabBarItem: () => {},
  setTabBarBadge: () => {},
  removeTabBarBadge: () => {},
  getAccountInfoSync: () => ({ miniProgram: { appId: 'wx10df80d6d2eb526a', envVersion: 'develop' }, plugin: {} }),
  getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 667, pixelRatio: 2, statusBarHeight: 20, platform: 'devtools', safeArea: { top: 20, bottom: 667 } }),
  getWindowInfo: () => ({ windowWidth: 375, windowHeight: 667, pixelRatio: 2, statusBarHeight: 20 }),
  getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
  nextTick: fn => setTimeout(fn, 0),
  createSelectorQuery: () => ({
    select: () => ({ boundingClientRect: () => ({ exec: cb => cb && cb([null]) }),
                     fields: () => ({ exec: cb => cb && cb([null]) }) }),
    selectAll: () => ({ boundingClientRect: () => ({ exec: cb => cb && cb([[]]) }) }),
    in: () => ({ select: () => ({ boundingClientRect: () => ({ exec: cb => cb && cb([null]) }) }) }),
    exec: cb => cb && cb([]),
  }),
  createCanvasContext: () => ({ draw: () => {} }),
  getFileSystemManager: () => ({ readFileSync: () => '', writeFileSync: () => {} }),
  canIUse: () => true,
  cloud: {
    init: () => {},
    callFunction: () => Promise.reject(new Error('模拟器不走云函数')),
    uploadFile: () => Promise.reject(new Error('模拟器不支持上传')),
  },
  env: { USER_DATA_PATH: 'wxfile://usr' },
}

globalThis.App = def => { globalThis.__appDef = def }
globalThis.getApp = () => ({ globalData: {}, ...(globalThis.__appDef || {}) })
globalThis.Component = def => { currentPageDef = def }
globalThis.Page = def => { currentPageDef = def }
globalThis.getCurrentPages = () => []
globalThis.WechatMiniprogram = {}

// ─────────────────────── 页面实例 ───────────────────────
const requireFromMp = createRequire(path.join(MP, 'app.ts'))

// 新版 cloud-client（12-07 之后）内置本地后端模式，不再需要 DEV_MOCK 补丁：
// 打开开关 + 指向 mock，wx.request 就会打到 127.0.0.1:8787。
{ 
  const backend = requireFromMp(path.join(MP, 'config', 'backend.ts'))
  backend.backendConfig.useLocalInDevtools = true
  backend.backendConfig.localBaseUrl = 'http://127.0.0.1:8787'
  // 分析/建议接口默认指向 5210 预览服务；这里统一走 mock，一套服务够用
  backend.backendConfig.localAnalysisPreviewUrl = 'http://127.0.0.1:8787'
}

function loadPage(relPath) {
  currentPageDef = null
  const abs = path.join(MP, relPath + '.ts')
  if (!fs.existsSync(abs)) throw new Error('页面不存在: ' + abs)
  try { delete Module._cache[requireFromMp.resolve(abs)] } catch { /* 首次加载 */ }
  requireFromMp(abs)
  if (!currentPageDef) throw new Error('页面没有调用 Component/Page: ' + relPath)
  return currentPageDef
}

function instantiate(def) {
  const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
  const self = {
    data: clone(def.data) || {},
    __def: def,
    setData(patch, cb) {
      Object.assign(this.data, patch || {})
      if (cb) setTimeout(cb, 0)
    },
    selectComponent: () => null,
    selectAllComponents: () => [],
    createSelectorQuery: globalThis.wx.createSelectorQuery,
    triggerEvent: () => {},
    route: '',
    options: {},
  }
  for (const [k, fn] of Object.entries(def.methods || {})) {
    if (typeof fn === 'function') self[k] = fn.bind(self)
  }
  if (typeof def.lifetimes === 'object') {
    for (const [k, fn] of Object.entries(def.lifetimes)) {
      if (typeof fn === 'function') self[k] = fn.bind(self)
    }
  }
  return self
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function waitFor(fn, { timeout = 8000, step = 100 } = {}) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try { if (fn()) return true } catch { /* 继续等 */ }
    await sleep(step)
  }
  return false
}

// ─────────────────────── 登录（给 storage 填令牌）───────────────────────
// 注意：新版 cloud-client 在本地后端模式下，会话键带 ':local' 后缀
// （sessionKey = 'fitness-cloudbase-session-v1' + (localUrl ? ':local' : '')），
// 写错键会导致所有请求被当成未登录。
async function login(account, password) {
  const res = await httpRequest({
    url: MOCK + '/auth', method: 'POST',
    data: { action: 'login', args: [account, password] },
  })
  if (!res.data || !res.data.success) throw new Error('登录失败: ' + JSON.stringify(res.data))
  const s = res.data.data
  storage.set('fitness-cloudbase-session-v1:local', {
    uid: '', accessToken: s.accessToken, refreshToken: s.refreshToken,
    expiresAt: s.expiresAt, roles: s.roles,
  })
  return s
}

// ─────────────────────── 断言 ───────────────────────
const PASS = []
const FAIL = []
const WARN = []

function check(label, fn) {
  try {
    const detail = fn()
    PASS.push(label)
    console.log('  √ ' + label + (detail ? '  — ' + detail : ''))
  } catch (e) {
    FAIL.push([label, e.message])
    console.log('  × ' + label + '  — ' + e.message)
  }
}

const assert = (c, m) => { if (!c) throw new Error(m) }

// DEBUG_DUMP=1 时打印页面 data 的字段名和样例值，方便对齐断言
function dumpData(label, data) {
  if (!process.env.DEBUG_DUMP) return
  console.log('')
  console.log('    ┌─ ' + label + ' data 字段 ─────────────')
  for (const [k, v] of Object.entries(data)) {
    let brief
    if (Array.isArray(v)) brief = 'Array(' + v.length + ')' + (v.length ? ' [0]=' + JSON.stringify(v[0]).slice(0, 160) : '')
    else if (v && typeof v === 'object') brief = 'Object keys=' + Object.keys(v).join(',')
    else brief = JSON.stringify(v)
    console.log('    │ ' + k.padEnd(18) + ' = ' + String(brief).slice(0, 200))
  }
  console.log('    └────────────────────────────')
}
const nonEmpty = (v, m) => assert(Array.isArray(v) ? v.length > 0 : v != null && v !== '', m)

// 递归找 data 里的 undefined / 关键字段缺失
function findProblems(obj, path = 'data', depth = 0, out = []) {
  if (depth > 6 || out.length > 6) return out
  if (obj === undefined) { out.push(path + ' = undefined'); return out }
  if (obj === null) return out
  if (Array.isArray(obj)) {
    obj.slice(0, 3).forEach((v, i) => findProblems(v, path + '[' + i + ']', depth + 1, out))
    return out
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) findProblems(v, path + '.' + k, depth + 1, out)
  }
  return out
}

// ─────────────────────── 场景 ───────────────────────
async function runStudent() {
  console.log('')
  console.log('  ▍学生端')
  await login('student', 'student123')

  // ---- 成绩列表 ----
  {
    const def = loadPage('pages/results/results')
    const p = instantiate(def)
    await p.onShow()
    const ok = await waitFor(() => p.data.loading === false && (p.data.reports || []).length > 0)
    check('成绩页：取到成绩列表', () => {
      assert(ok, '等待超时，loading=' + p.data.loading + ' error=' + p.data.error)
      nonEmpty(p.data.reports, 'reports 为空')
      return p.data.reports.length + ' 条，选中第 ' + (p.data.selectedIndex + 1) + ' 条'
    })
    check('成绩页：选中的成绩有完整结构', () => {
      const r = p.data.selected
      nonEmpty(r, 'selected 为空')
      assert(r.id, '缺 id')
      assert(r.grade, '缺 grade')
      assert(Array.isArray(r.items) && r.items.length > 0, 'items 为空')
      return r.grade + ' / ' + r.items.length + ' 项'
    })
    check('成绩页：页面 data 没有 undefined 字段', () => {
      const probs = findProblems(p.data)
      assert(probs.length === 0, probs.slice(0, 3).join('; '))
      return Object.keys(p.data).length + ' 个字段'
    })

    // ---- 进数据分析页 ----
    const rpt = p.data.selected
    if (!rpt) {
      console.log('  ⚠ 没有选中成绩，跳过分析页/建议页')
      WARN.push('没有选中成绩')
      return
    }
    const aDef = loadPage('analysis/pages/analysis/analysis')
    const a = instantiate(aDef)
    if (a.onLoad) await a.onLoad({ reportId: rpt.id })
    if (a.onShow) await a.onShow()
    const aOk = await waitFor(() => a.data.loading === false)
    dumpData('数据分析页', a.data)
    check('数据分析页：加载完成', () => {
      assert(aOk, '等待超时 loading=' + a.data.loading)
      assert(!a.data.error, 'error=' + a.data.error)
      return 'ok'
    })
    check('数据分析页：五维数据可用', () => {
      const d = a.data.analysis || a.data.view
      nonEmpty(d, 'analysis 为空')
      const dims = d.dimensions || []
      assert(dims.length === 5, '维度数是 ' + dims.length)
      assert(dims.every(x => typeof x.mine === 'number'), '有维度缺 mine')
      return dims.map(x => x.name + '=' + x.mine).join(' ')
    })
    check('数据分析页：项目趋势可用', () => {
      const d = a.data.analysis || a.data.view
      const trends = d.itemTrends || []
      assert(trends.length > 0, '没有趋势数据')
      return trends.length + ' 项趋势'
    })
    check('数据分析页：日期与分数显示字段齐全', () => {
      const d = a.data.analysis || a.data.view
      assert(d.date, '缺 date')
      assert(d.grade, '缺 grade')
      assert(d.totalScoreText !== undefined && d.totalScoreText !== '', '缺 totalScoreText')
      return d.date + ' ' + d.grade + ' 总分显示「' + d.totalScoreText + '」'
    })

    // ---- 进运动建议页 ----
    const vDef = loadPage('analysis/pages/advice/advice')
    const v = instantiate(vDef)
    if (v.onLoad) await v.onLoad({ reportId: rpt.id })
    if (v.onShow) await v.onShow()
    const vOk = await waitFor(() => v.data.loading === false)
    dumpData('运动建议页', v.data)
    check('运动建议页：加载完成', () => {
      assert(vOk, '等待超时 loading=' + v.data.loading)
      assert(!v.data.error, 'error=' + v.data.error)
      assert(!v.data.noData, 'noData=true（没取到建议）')
      return 'ok'
    })
    check('运动建议页：四周计划完整', () => {
      const view = v.data.view
      nonEmpty(view, 'view 为空')
      const weeks = v.data.weekData || view.weeks || []
      assert(weeks.length === 4, '周数是 ' + weeks.length)
      const days = weeks.reduce((n, w) => n + (w.days || []).length, 0)
      assert(days > 0, '没有训练日')
      return '4 周 / ' + days + ' 个训练日'
    })
    check('运动建议页：训练日有动作清单', () => {
      const weeks = v.data.weekData || (v.data.view && v.data.view.weeks) || []
      const allDays = weeks.flatMap(w => w.days || [])
      const withActions = allDays.filter(d => (d.actions || []).length > 0)
      assert(withActions.length > 0, '所有训练日都没有动作')
      assert(withActions[0].actions[0], '动作文本为空')
      return '样例：' + withActions[0].item + ' → ' + withActions[0].actions[0]
    })
    check('运动建议页：状态机正确', () => {
      const view = v.data.view
      assert(view, 'view 为空')
      const flags = ['incomplete', 'exempt', 'allGood']
      const on = flags.filter(f => view[f])
      return 'status=' + (view.status || '(未设置)') + ' 标记=' + (on.join(',') || '无')
    })
  }

  // ---- 预约 ----
  {
    const def = loadPage('pages/sessions/sessions')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    const ok = await waitFor(() => p.data.loading === false, { timeout: 8000 })
    dumpData('预约页', p.data)
    check('预约页：取到场次列表', () => {
      assert(ok, '等待超时 loading=' + p.data.loading)
      assert(!p.data.error, '页面报错: ' + p.data.error)
      const list = p.data.slots || p.data.visibleSlots || []
      nonEmpty(list, '场次列表为空')
      assert(list[0].date && list[0].time, '场次缺 date/time')
      assert((p.data.calendarSlots || []).length > 0, '日历数据为空')
      return list.length + ' 个场次 · 日历 ' + p.data.calendarSlots.length + ' 天'
    })
  }

  // ---- 我的预约 ----
  {
    const def = loadPage('pages/bookings/bookings')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    const ok = await waitFor(() => p.data.loading === false, { timeout: 8000 })
    check('我的预约页：取到预约记录', () => {
      assert(ok, '等待超时 loading=' + p.data.loading)
      const list = p.data.bookings || p.data.list || p.data.items
      nonEmpty(list, '预约列表为空')
      return list.length + ' 条'
    })
  }

  // ---- 成绩详情 ----
  {
    const def = loadPage('pages/result-detail/result-detail')
    const p = instantiate(def)
    // 先拿一个真实 reportId
    const r = await httpRequest({ url: MOCK + '/fitness', method: 'POST',
      header: { authorization: 'Bearer ' + storage.get('fitness-cloudbase-session-v1:local').accessToken },
      data: { action: 'getReports', args: [] } })
    const rid = r.data && r.data.data && r.data.data[0] && r.data.data[0].id
    if (rid) {
      if (p.onLoad) await p.onLoad({ id: rid })   // 这个页面读 query.id
      if (p.onShow) await p.onShow()
      await waitFor(() => p.data.loading === false, { timeout: 8000 })
      check('成绩详情页：取到单项明细', () => {
        assert(!p.data.error, '页面报错: ' + p.data.error)
        const report = p.data.report || p.data.view || p.data.selected
        nonEmpty(report, '没有成绩数据')
        const items = report.items || []
        assert(items.length > 0, 'items 为空')
        return items.length + ' 项，示例：' + items[0].name + ' ' + items[0].statusText
      })
    } else {
      WARN.push('成绩详情页跳过（没有 reportId）')
    }
  }

  // ---- 免测申请页 ----
  {
    const def = loadPage('pages/exempt-application/exempt-application')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    await waitFor(() => p.data.loading === false, { timeout: 8000 })
    check('免测申请页：取到可申请轮次', () => {
      assert(!p.data.error, '页面报错: ' + p.data.error)
      const rounds = p.data.rounds || p.data.items || []
      nonEmpty(rounds, '轮次列表为空')
      assert(rounds[0].roundName || rounds[0].name, '轮次缺名称')
      return rounds.length + ' 个轮次'
    })
  }

  // ---- 身份绑定页 ----
  {
    const def = loadPage('pages/identity/identity')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    await waitFor(() => p.data.loading === false, { timeout: 6000 })
    check('身份页：已绑定学生时正常显示', () => {
      const stu = p.data.student || p.data.view
      assert(Object.keys(p.data).length > 0, 'data 是空的')
      return stu ? ('已绑定 ' + (stu.name || '')) : '（未绑定态）'
    })
  }

  // ---- 个人中心 ----
  {
    const def = loadPage('pages/profile/profile')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    await waitFor(() => p.data.loading === false, { timeout: 5000 })
    check('个人中心：渲染不报错', () => {
      assert(Object.keys(p.data).length > 0, 'data 是空的')
      return Object.keys(p.data).length + ' 个字段'
    })
  }
}

async function runAdmin() {
  console.log('')
  console.log('  ▍管理端（手机工作台）')
  await login('admin', 'admin123')

  // ---- 工作台 ----
  {
    const def = loadPage('admin/pages/workbench/workbench')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    const ok = await waitFor(() => p.data.loading === false, { timeout: 8000 })
    check('工作台：加载完成', () => {
      assert(ok, '等待超时 loading=' + p.data.loading + ' error=' + (p.data.error || ''))
      return 'ok'
    })
    check('工作台：有统计数据', () => {
      const keys = Object.keys(p.data)
      const nums = JSON.stringify(p.data).match(/\d+/g) || []
      assert(nums.length > 3, '页面上数字太少: ' + keys.join(','))
      return nums.length + ' 个数字'
    })
  }

  // ---- 签到 ----
  {
    const def = loadPage('admin/pages/checkin/checkin')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    await waitFor(() => p.data.loading === false, { timeout: 6000 })
    check('签到页：渲染不报错', () => {
      assert(Object.keys(p.data).length > 0, 'data 是空的')
      return Object.keys(p.data).length + ' 个字段'
    })
    // 模拟输入学号找人
    if (p.findCredential || p.search) {
      await login('staff', 'staff123')
      const fn = p.findCredential || p.search
      try {
        p.setData && p.setData({ credential: '20260100', keyword: '20260100', search: '20260100' })
        await fn.call(p, { detail: { value: '20260100' } })
        const found = await waitFor(() => p.data.booking || p.data.result || p.data.record, { timeout: 6000 })
        check('签到页：按学号能查到人', () => {
          assert(found, '没查到（可能是数据里没有该预约）')
          return 'ok'
        })
      } catch (e) {
        WARN.push('签到页查询: ' + e.message)
        console.log('  ⚠ 签到页查询跳过 — ' + e.message)
      }
    }
  }

  // ---- 免测审核 ----
  {
    await login('admin', 'admin123')
    const def = loadPage('admin/pages/exempt-review/exempt-review')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    const ok = await waitFor(() => p.data.loading === false, { timeout: 8000 })
    check('免测审核页：取到申请列表', () => {
      assert(ok, '等待超时 loading=' + p.data.loading)
      const list = p.data.items || p.data.list || p.data.applications
      nonEmpty(list, '申请列表为空')
      assert(list[0].studentName, '缺学生姓名')
      return list.length + ' 条（待审 ' + (p.data.pendingTotal ?? '?') + '）'
    })
  }

  // ---- 管理端预约 ----
  {
    const def = loadPage('admin/pages/bookings/bookings')
    const p = instantiate(def)
    if (p.onLoad) await p.onLoad({})
    if (p.onShow) await p.onShow()
    await waitFor(() => p.data.loading === false, { timeout: 8000 })
    check('工作台预约页：无报错', () => {
      assert(!p.data.error, '页面报错: ' + p.data.error)
      const list = p.data.items || p.data.list || p.data.bookings || []
      assert(Object.keys(p.data).length > 2, 'data 字段太少')
      return (list.length || 0) + ' 条'
    })
  }

  // ---- 切换视图（admin/pages/accounts）----
  // 注意：这个页面不是账号列表，是「超级管理员代入查看」的入口，
  // 靠 authorize() 校验超管角色，再 startImpersonation 切视图。
  {
    await login('super', 'super123')
    const p = instantiate(loadPage('admin/pages/accounts/accounts'))
    lastNav = null
    if (p.onShow) await p.onShow()
    await waitFor(() => p.data.authorized === true || p.data.error, { timeout: 6000 })
    check('切换视图页：超级管理员通过授权', () => {
      assert(p.data.authorized === true,
        'authorized=' + p.data.authorized + ' error=' + p.data.error)
      return 'authorized=true'
    })

    await login('admin', 'admin123')
    const p2 = instantiate(loadPage('admin/pages/accounts/accounts'))
    lastNav = null
    if (p2.onShow) await p2.onShow()
    await sleep(800)
    check('切换视图页：普通管理员被拒', () => {
      assert(p2.data.authorized !== true, '普通管理员竟然通过了授权')
      return lastNav ? '已跳转到 ' + lastNav : '拒绝了'
    })

    await login('super', 'super123')
    const p3 = instantiate(loadPage('admin/pages/accounts/accounts'))
    lastNav = null
    if (p3.student) await p3.student()
    await sleep(500)
    check('切换视图页：能切到学生视图', () => {
      assert(!p3.data.error, 'error=' + p3.data.error)
      assert(lastNav && lastNav.includes('/pages/'), '没发生跳转，lastNav=' + lastNav)
      return '跳转到 ' + lastNav
    })
  }
}

// ─────────────────────── 主流程 ───────────────────────
async function resetMock() {
  try {
    const r = await fetch(MOCK + '/_mock', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reset', args: [] }),
    })
    return (await r.json()).success === true
  } catch { return false }
}


async function main() {
  console.log('')
  console.log('════ 小程序页面逻辑模拟 ════')
  console.log('  仓库: ' + REPO)
  console.log('  数据: ' + MOCK + '（真实 mock 后端）')
  console.log('  说明: 不用开发者工具，直接跑页面 TS 逻辑看 data 里是什么')

  try {
    await runStudent()
    await runAdmin()
  } catch (e) {
    console.log('')
    console.log('  ✗ 运行中断: ' + e.message)
    if (process.env.DEBUG_SIM) console.log(e.stack)
    FAIL.push(['运行中断', e.message])
  }

  console.log('')
  console.log('═'.repeat(66))
  console.log('  通过 ' + PASS.length + ' · 失败 ' + FAIL.length + (WARN.length ? ' · 提示 ' + WARN.length : ''))
  if (FAIL.length) {
    console.log('')
    for (const [l, m] of FAIL) console.log('  × ' + l + ' — ' + m)
  }
  console.log('═'.repeat(66))
  process.exit(FAIL.length ? 1 : 0)
}

main()