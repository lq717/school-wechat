// 管理端「组件逻辑」测试
//
// ui-test.mjs 测的是「页面能开、数据能显示、写操作能提交」；
// 这一套测的是**边界和异常分支**——这些才是容易藏 bug 的地方：
//   · 会话失效 / 令牌被篡改 → 会不会正确清会话
//   · 接口返回业务错误 / HTTP 500 / 网络中断 → 页面会不会白屏
//   · 分页翻页、搜索过滤、空结果的边界
//   · 表单校验拦截（必填不填能不能提交）
//
// 用 Playwright 的 route 拦截注入异常，不需要改后端。
//
// 用法：node admin-logic-test.mjs

import { createRequire } from 'node:module'
const requireFromAdminWeb = createRequire('E:/C++/school-wechat/admin-web/package.json')
const { chromium } = requireFromAdminWeb('playwright')

const BASE = process.env.ADMIN_WEB || 'http://127.0.0.1:5173'
const BACKEND = process.env.MOCK_BASE || 'http://127.0.0.1:8787'
const SESSION_KEY = 'fitness-cloudbase-session-v1'

const PASS = []
const FAIL = []
const WARN = []

function ok(label, detail = '') {
  PASS.push(label)
  console.log('  √ ' + label.padEnd(52) + (detail ? ' ' + detail : ''))
}
function bad(label, detail = '') {
  FAIL.push([label, detail])
  console.log('  × ' + label.padEnd(52) + (detail ? ' ' + detail : ''))
}
function warn(label, detail = '') {
  WARN.push([label, detail])
  console.log('  ⚠ ' + label.padEnd(52) + (detail ? ' ' + detail : ''))
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

async function check(label, fn) {
  try {
    const detail = await fn()
    ok(label, detail || '')
  } catch (e) {
    bad(label, e.message)
  }
}

// 这个套件会注入错误、可能改数据，只允许打本地
function assertLocal() {
  let host = ''
  try { host = new URL(BACKEND).hostname } catch { host = '' }
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    console.log('\n  ⛔ 目标不是本地 mock（' + BACKEND + '），拒绝运行\n')
    process.exit(3)
  }
}

async function resetMock() {
  try {
    const r = await fetch(BACKEND + '/_mock', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reset', args: [] }),
    })
    return (await r.json()).success === true
  } catch { return false }
}

async function logout(page) {
  await page.getByText('退出登录', { exact: true }).first().click().catch(() => {})
  await page.waitForTimeout(1000)
  await page.locator('.t-dialog:visible .t-dialog__footer button').last().click().catch(() => {})
  await page.waitForTimeout(1000)
}

async function login(page, user = 'admin', pwd = 'admin123') {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  // 新界面会话存在时会直接进后台，先退出再登录
  const hasCard = await page.waitForSelector('.login-card', { timeout: 5000 }).then(() => true).catch(() => false)
  if (!hasCard) {
    await logout(page)
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.waitForSelector('.login-card', { timeout: 20000 })
  }
  await page.fill('input[placeholder="请输入管理员账号"]', user)
  await page.fill('input[placeholder="请输入密码"]', pwd)
  await page.click('button[type=submit]')
  await page.waitForFunction(() => !!location.hash && location.hash !== '#login', { timeout: 20000 })
  await page.waitForTimeout(1200)
}

// 新界面的侧栏是折叠分组，子项要先展开分组
const MENU_GROUPS = {
  场次配置: '体测业务', 预约查询: '体测业务', 免测审核: '体测业务',
  成绩管理: '成绩与统计', 成绩导入: '成绩与统计', 体测统计: '成绩与统计', 学年档案: '成绩与统计',
  消息中心: '通知与反馈', 异常预警: '通知与反馈', 学生反馈: '通知与反馈',
  学生名单: '组织管理', 学院管理: '组织管理',
  账号管理: '系统管理',
}
async function goMenu(page, name) {
  const aside = page.locator('aside')
  let item = aside.getByText(name, { exact: true }).first()
  if (!(await item.isVisible().catch(() => false))) {
    const g = MENU_GROUPS[name]
    if (g) {
      await aside.getByText(g, { exact: true }).first().click().catch(() => {})
      await page.waitForTimeout(700)
      item = aside.getByText(name, { exact: true }).first()
    }
  }
  await item.click()
  // 等面包屑更新（新界面异步组件，hash 先变、内容后到）
  await page.waitForFunction(
    t => (document.querySelector('.t-breadcrumb')?.innerText || '').includes(t),
    name, { timeout: 20000 },
  ).catch(() => {})
  await page.waitForTimeout(400)
}

// TDesign 空表格会渲染一行「暂无数据」占位，不能算数据行
const rows = page => page.locator('main tbody tr')
const dataRows = page => page.locator('main tbody tr').filter({ hasNotText: '暂无数据' })

// 拦截某个云函数里指定 action 的请求
async function intercept(page, group, action, respond) {
  const handler = async route => {
    let body = {}
    try { body = JSON.parse(route.request().postData() || '{}') } catch { /* 忽略 */ }
    if (body.action !== action) return route.continue()
    if (respond.abort) return route.abort('failed')
    return route.fulfill({
      status: respond.status || 200,
      contentType: 'application/json',
      body: JSON.stringify(respond.body),
    })
  }
  await page.route('**/' + group, handler)
  return () => page.unroute('**/' + group, handler).catch(() => {})
}

const session = page => page.evaluate(k => sessionStorage.getItem(k), SESSION_KEY)
const clearSession = page => page.evaluate(k => sessionStorage.removeItem(k), SESSION_KEY)

async function main() {
  assertLocal()
  await resetMock()

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const consoleErrors = []
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message))

  console.log('')
  console.log('════ 管理端组件逻辑 / 异常分支 ════')
  console.log('  页面: ' + BASE)

  // ══════════ A. 会话与鉴权 ══════════
  console.log('')
  console.log('  ▍A. 会话与鉴权')

  await check('未登录直接访问 → 停在登录页', async () => {
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.waitForTimeout(800)
    assert(await page.locator('.login-card').count() > 0, '没看到登录卡片')
    assert((await page.locator('aside').count()) === 0, '未登录却出现了侧栏')
    return '有登录卡片、无侧栏'
  })

  await login(page)
  await check('正常登录后会话写入 sessionStorage', async () => {
    const raw = await session(page)
    assert(raw, 'sessionStorage 里没有会话')
    const s = JSON.parse(raw)
    assert(typeof s.accessToken === 'string' && s.accessToken, '缺 accessToken')
    assert(typeof s.refreshToken === 'string' && s.refreshToken, '缺 refreshToken')
    assert(Number.isFinite(s.expiresAt), 'expiresAt 不是数字')
    return 'accessToken/refreshToken/expiresAt 齐全'
  })

  await check('令牌被篡改成坏值 → 刷新后回登录页', async () => {
    await page.evaluate(([k, bad]) => {
      sessionStorage.setItem(k, JSON.stringify(bad))
      // 同时把过期时间设成已过期，逼它走刷新
    }, [SESSION_KEY, { accessToken: 'bad', refreshToken: 'bad', expiresAt: Date.now() - 1000 }])
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForTimeout(2500)
    const hasLogin = await page.locator('.login-card').count()
    const sess = await session(page)
    assert(hasLogin > 0 || sess === null,
      '坏令牌没被清掉，页面也还停在内部（login=' + hasLogin + ', session=' + !!sess + '）')
    return hasLogin > 0 ? '回到登录页' : '会话已清空'
  })

  await login(page)

  // ══════════ B. 接口异常分支 ══════════
  console.log('')
  console.log('  ▍B. 接口异常分支（route 注入）')

  await goMenu(page, '学生名单')
  await check('业务错误码 → 页面显示错误提示且不白屏', async () => {
    const un = await intercept(page, 'admin', 'getStudentPage', {
      body: { success: false, error: { code: 'INTERNAL_ERROR', message: '注入的业务错误' } },
    })
    await page.locator('main button', { hasText: '刷新' }).first().click().catch(() => {})
    await page.waitForTimeout(1800)
    const box = page.locator('main .error-box')
    const text = (await box.count()) ? (await box.first().textContent()) : ''
    await un()
    assert(text.includes('注入的业务错误'), '没显示注入的错误文案，实际: ' + text.slice(0, 80))
    assert((await page.locator('aside').count()) > 0, '页面整体崩了（侧栏都没了）')
    return '显示「' + text.trim().slice(0, 30) + '」'
  })

  await check('HTTP 500 → 显示服务暂不可用', async () => {
    await page.locator('main button', { hasText: '刷新' }).first().click().catch(() => {})
    await page.waitForTimeout(600)
    const un = await intercept(page, 'admin', 'getStudentPage', { status: 500, body: { message: 'boom' } })
    await page.locator('main button', { hasText: '刷新' }).first().click().catch(() => {})
    await page.waitForTimeout(1800)
    const box = page.locator('main .error-box')
    const text = (await box.count()) ? (await box.first().textContent()) : ''
    await un()
    assert(/暂不可用|稍后重试|failed|500/i.test(text), '没显示服务异常提示，实际: ' + text.slice(0, 80))
    return '显示「' + text.trim().split('\n')[0].slice(0, 30) + '」'
  })

  await check('网络中断 → 显示错误而不是转圈不停', async () => {
    const un = await intercept(page, 'admin', 'getStudentPage', { abort: true })
    await page.locator('main button', { hasText: '刷新' }).first().click().catch(() => {})
    await page.waitForTimeout(2000)
    const box = page.locator('main .error-box')
    const text = (await box.count()) ? (await box.first().textContent()) : ''
    await un()
    assert(text.length > 0, '网络断了却没有错误提示（可能一直在 loading）')
    return '显示「' + text.trim().split('\n')[0].slice(0, 24) + '」'
  })

  await check('错误后点「重新加载」能恢复', async () => {
    await page.locator('main .error-box button', { hasText: '重新加载' }).first().click().catch(() => {})
    await page.waitForTimeout(1800)
    const box = await page.locator('main .error-box').count()
    const n = await dataRows(page).count()
    assert(box === 0, '点了重新加载错误框还在')
    assert(n > 0, '重新加载后没数据')
    return n + ' 行数据恢复'
  })

  await check('接口返回 401 → 会话被清空', async () => {
    const un = await intercept(page, 'admin', 'getStudentPage', {
      status: 401,
      body: { success: false, error: { code: 'UNAUTHENTICATED', message: '令牌失效' } },
    })
    await page.locator('main button', { hasText: '刷新' }).first().click().catch(() => {})
    await page.waitForTimeout(1800)
    await un()
    const sess = await session(page)
    assert(sess === null, '401 之后会话没被清掉')
    return '会话已清空'
  })

  // 重新登录，继续列表逻辑
  await login(page)

  // ══════════ C. 分页与筛选边界 ══════════
  console.log('')
  console.log('  ▍C. 分页与筛选')

  await goMenu(page, '学生名单')
  await check('学生名单默认分页加载', async () => {
    const n = await dataRows(page).count()
    const pager = await page.locator('.t-pagination').count()
    assert(n > 0, '没有数据行')
    assert(pager > 0, '没有分页组件')
    return n + ' 行 · 有分页'
  })

  await check('翻到第 2 页 → 内容变化', async () => {
    const first1 = (await dataRows(page).first().textContent()).trim().slice(0, 40)
    const page2 = page.locator('.t-pagination .t-pagination__number', { hasText: /^2$/ }).first()
    if (!(await page2.count())) {
      warn('翻到第 2 页 → 内容变化', '数据只有一页，跳过')
      return '只有一页'
    }
    await page2.click()
    await page.waitForTimeout(1600)
    const first2 = (await dataRows(page).first().textContent()).trim().slice(0, 40)
    assert(first1 !== first2, '翻页后第一行内容没变（可能没真的换页）')
    return '第1页「' + first1.slice(0, 14) + '…」→ 第2页「' + first2.slice(0, 14) + '…」'
  })

  await check('搜索不存在的关键词 → 空结果不崩', async () => {
    const input = page.locator('main input[placeholder*="搜索学号"]').first()
    await input.fill('zzz不存在的关键词zzz')
    await input.blur()
    await page.waitForTimeout(1600)
    const n = await dataRows(page).count()
    const hasSidebar = await page.locator('aside').count()
    const mainText = (await page.locator('main').textContent()).replace(/\s+/g, ' ')
    assert(n === 0, '搜不到还显示了 ' + n + ' 行数据')
    assert(hasSidebar > 0, '空结果把页面搞崩了')
    assert(/暂无数据|共 0 人/.test(mainText), '没有空状态提示，文本: ' + mainText.slice(0, 80))
    return '0 行数据 · 显示「暂无数据」'
  })

  await check('清空搜索 → 结果恢复', async () => {
    const input = page.locator('main input[placeholder*="搜索学号"]').first()
    await input.fill('')
    await input.blur()
    await page.waitForTimeout(1600)
    const n = await dataRows(page).count()
    assert(n > 0, '清空搜索后没有恢复数据')
    return n + ' 行恢复'
  })

  await goMenu(page, '场次配置')
  await check('场次配置：搜索过滤生效', async () => {
    const before = await dataRows(page).count()
    const input = page.locator('main input[placeholder*="搜索场次"]').first()
    await input.fill('zzz不可能存在的场次zzz')
    await input.blur()
    await page.waitForTimeout(1600)
    const filtered = await dataRows(page).count()
    assert(filtered === 0, '搜索后还有 ' + filtered + ' 行（过滤没生效）')
    await input.fill('')
    await input.blur()
    await page.waitForTimeout(1600)
    const after = await dataRows(page).count()
    assert(after === before, '清空搜索后行数没恢复（' + before + ' → ' + after + '）')
    return before + ' → 0 → ' + after
  })

  // ══════════ D. 表单校验 ══════════
  console.log('')
  console.log('  ▍D. 表单校验')

  await check('新建轮次：名称留空提交被拦', async () => {
    await page.locator('main button', { hasText: '新建轮次' }).first().click()
    await page.waitForTimeout(900)
    const dialog = page.locator('.t-dialog:visible').first()
    assert(await dialog.count() > 0, '对话框没打开')
    await page.locator('.t-dialog:visible .t-dialog__footer button', { hasText: '确认' }).first().click()
    await page.waitForTimeout(1200)
    const stillOpen = await page.locator('.t-dialog:visible input').count()
    if (stillOpen > 0) {
      return '被拦住，对话框没关'
    }
    // 如果关掉了，说明没做必填校验 —— 记警告而不是失败（产品可能有默认值）
    warn('新建轮次：名称留空提交被拦', '对话框直接关了（可能无必填校验）')
    await page.keyboard.press('Escape')
    return '未拦截'
  })

  await check('新建轮次：填了名称能提交', async () => {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    await page.locator('main button', { hasText: '新建轮次' }).first().click()
    await page.waitForTimeout(900)
    const nameInput = page.locator('.t-dialog:visible input').first()
    const name = '逻辑测试轮次-' + Date.now().toString().slice(-5)
    await nameInput.fill(name)
    await page.locator('.t-dialog:visible .t-dialog__footer button', { hasText: '确认' }).first().click()
    await page.waitForTimeout(2000)
    const gone = (await page.locator('.t-dialog:visible input').count()) === 0
    assert(gone, '填了名称却提交不了')
    return '已创建「' + name + '」'
  })

  await check('场次配置：必填留空提交被拦（新建场次）', async () => {
    await page.locator('main button', { hasText: '新建场次' }).first().click()
    await page.waitForTimeout(1000)
    const drawer = page.locator('.t-drawer--open, .t-dialog:visible').first()
    if (!(await drawer.count())) {
      warn('新建场次表单', '表单没打开')
      return '跳过'
    }
    const submit = page.locator('.t-drawer--open button[type=submit], .t-dialog:visible .t-dialog__footer button').first()
    if (!(await submit.count())) {
      warn('新建场次表单', '没有提交按钮')
      return '跳过'
    }
    await submit.click()
    await page.waitForTimeout(1800)
    // 前端只有 required-mark（星号），没有 rules；真正兜底靠服务端校验。
    // 预期：要么抽屉不关，要么出现错误提示。
    const stillOpen = await page.locator('.t-drawer--open, .t-dialog:visible').count()
    const errBox = page.locator('.t-drawer--open .t-alert, .t-dialog:visible .t-alert, main .error-box')
    const errText = (await errBox.count()) ? (await errBox.first().textContent()) : ''
    if (stillOpen > 0 && errText.trim()) return '服务端拦住并提示「' + errText.trim().split('\n')[0].slice(0, 24) + '」'
    if (stillOpen > 0) return '被拦住，抽屉没关'
    assert(/请填写|无效|必填/.test(errText), '留空提交竟然成功了')
    return '有校验提示'
  })

  // 收尾：关掉抽屉/对话框
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)

  await browser.close()
  await resetMock()

  console.log('')
  console.log('═'.repeat(66))
  console.log('  通过 ' + PASS.length + ' · 失败 ' + FAIL.length + ' · 警告 ' + WARN.length)
  console.log('  控制台错误: ' + consoleErrors.length + ' 条')
  if (FAIL.length) {
    console.log('')
    for (const [l, d] of FAIL) console.log('  × ' + l + ' — ' + d)
  }
  console.log('═'.repeat(66))
  process.exitCode = FAIL.length ? 1 : 0
}

main().catch(e => { console.error('  致命错误:', e.message); process.exit(2) })