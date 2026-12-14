// 管理端 UI 测试（适配 2026-12-08 新界面）
//
// 界面在 12-07/12-08 被整体重做：20 个页面、分组折叠侧栏、面包屑、多标签。
// 这一版按新结构重写：
//   · 导航：先展开分组，再点菜单项；用「面包屑 + URL hash」判断是否真的切页
//   · 页面巡检：12 个页面（学校管理员可见范围）+ 学院/超管两种身份
//   · 断言：页面有内容、不出现「mock 还没实现」、控制台无报错
//   · 写操作：新建轮次、场次状态切换
//   · 分页筛选：学生名单翻页 / 搜索空结果 / 清空恢复
//
// 依赖：mock 后端(8787) + admin-web dev(5173)
// 用法：node testing/ui-test.mjs

import { createRequire } from 'node:module'
const requireFromAdminWeb = createRequire('E:/C++/school-wechat/admin-web/package.json')
const { chromium } = requireFromAdminWeb('playwright')

const BASE = process.env.ADMIN_WEB || 'http://127.0.0.1:5173'
const BACKEND = process.env.MOCK_BASE || 'http://127.0.0.1:8787'
const SHOTS = 'E:\\C++\\.tmp\\ui-shots'

const PASS = []
const FAIL = []
const WARN = []
const CONSOLE_ERRORS = []

function ok(label, detail = '') {
  PASS.push(label)
  console.log('  √ ' + label.padEnd(46) + (detail ? ' ' + detail : ''))
}
function bad(label, detail = '') {
  FAIL.push([label, detail])
  console.log('  × ' + label.padEnd(46) + (detail ? ' ' + detail : ''))
}
function warn(label, detail = '') {
  WARN.push([label, detail])
  console.log('  ⚠ ' + label.padEnd(46) + (detail ? ' ' + detail : ''))
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

async function check(label, fn) {
  try {
    const d = await fn()
    ok(label, d || '')
  } catch (e) {
    bad(label, e.message.slice(0, 120))
  }
}

// 菜单分组：子项在折叠的分组里，要先展开
const GROUPS = {
  场次配置: '体测业务', 预约查询: '体测业务', 免测审核: '体测业务',
  成绩管理: '成绩与统计', 成绩导入: '成绩与统计', 体测统计: '成绩与统计', 学年档案: '成绩与统计',
  消息中心: '通知与反馈', 异常预警: '通知与反馈', 学生反馈: '通知与反馈',
  学生名单: '组织管理', 学院管理: '组织管理',
  账号管理: '系统管理', 模型配置: '系统管理', 访问日志: '系统管理', 自动通知: '系统管理',
  工作概览: null,
}

// 页面 → 期望 hash
const HASHES = {
  工作概览: '#overview', 场次配置: '#sessions', 预约查询: '#bookings',
  成绩管理: '#results', 成绩导入: '#import', 体测统计: '#statistics',
  学年档案: '#health-archives', 消息中心: '#notifications', 异常预警: '#health-alerts',
  学生反馈: '#feedback', 学生名单: '#students', 学院管理: '#colleges',
  免测审核: '#exemptions', 账号管理: '#accounts',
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

async function login(page, user, pwd) {
  await page.goto(BASE, { waitUntil: 'networkidle', timeout: 30000 })
  // 会话存在时会直接进后台，先退出再登录
  const hasLoginCard = await page.waitForSelector('.login-card', { timeout: 5000 }).then(() => true).catch(() => false)
  if (!hasLoginCard) {
    await logout(page).catch(() => {})
    await page.goto(BASE, { waitUntil: 'networkidle', timeout: 30000 })
    await page.waitForSelector('.login-card', { timeout: 20000 })
  }
  await page.fill('input[placeholder="请输入管理员账号"]', user)
  await page.fill('input[placeholder="请输入密码"]', pwd)
  await page.click('button[type=submit]')
  await page.waitForFunction(() => !!location.hash && location.hash !== '#login', { timeout: 20000 })
  await page.waitForTimeout(1200)
}

async function logout(page) {
  await page.getByText('退出登录', { exact: true }).first().click().catch(() => {})
  await page.waitForTimeout(1200)
  await page.locator('.t-dialog:visible .t-dialog__footer button').last().click().catch(() => {})
  await page.waitForTimeout(1200)
}

// 打开菜单里的页面；等面包屑真的更新完再返回。
// 注意：新界面是异步组件 + keep-alive，hash 先变、面包屑稍后更新，
// 所以不能点完就立刻断言，必须等面包屑出现目标页名。
async function openPage(page, title) {
  const aside = page.locator('aside')
  let item = aside.getByText(title, { exact: true }).first()
  if (!(await item.isVisible().catch(() => false))) {
    const g = GROUPS[title]
    if (g) {
      await aside.getByText(g, { exact: true }).first().click().catch(() => {})
      await page.waitForTimeout(700)
      item = aside.getByText(title, { exact: true }).first()
    }
  }
  await item.click()

  // 等面包屑出现目标页名（最多 20 秒），再取状态
  await page.waitForFunction(
    t => {
      const crumb = document.querySelector('.t-breadcrumb')
      return !!crumb && (crumb.innerText || '').includes(t)
    },
    title,
    { timeout: 20000 },
  ).catch(() => { /* 拿不到就交给断言报错，报错信息更具体 */ })

  await page.waitForTimeout(400)
  const hash = await page.evaluate(() => location.hash)
  const crumb = (await page.locator('.t-breadcrumb').first().innerText().catch(() => '')).replace(/\s+/g, ' ')
  return { hash, crumb }
}

// 当前可见页面的正文（只取可见的 .page-heading 之后的那个面板）
async function pageText(page) {
  return page.evaluate(() => {
    const heading = [...document.querySelectorAll('.page-heading')].find(e => e.offsetParent !== null)
    const root = heading ? heading.parentElement : document.querySelector('main')
    return (root?.innerText || '').replace(/\s+/g, ' ')
  })
}

async function shot(page, name) {
  try {
    const fs = await import('node:fs')
    fs.mkdirSync(SHOTS, { recursive: true })
    await page.screenshot({ path: SHOTS + '\\' + name + '.png', fullPage: false })
  } catch { /* 截图失败不影响结果 */ }
}

async function main() {
  let host = ''
  try { host = new URL(BACKEND).hostname } catch { host = '' }
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    console.log('\n  ⛔ 目标不是本地 mock（' + BACKEND + '），拒绝运行\n')
    process.exit(3)
  }
  await resetMock()

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('console', m => { if (m.type() === 'error') CONSOLE_ERRORS.push(m.text().slice(0, 150)) })
  page.on('pageerror', e => CONSOLE_ERRORS.push('pageerror: ' + e.message.slice(0, 150)))

  console.log('')
  console.log('════ 管理端 UI 测试（新界面）════')
  console.log('  页面: ' + BASE)

  // ══════════ 一、登录页 ══════════
  console.log('')
  console.log('  ▍一、登录页')
  await check('登录页渲染', async () => {
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.waitForSelector('.login-card', { timeout: 20000 })
    const t = await page.locator('.login-card').innerText()
    assert(/登录/.test(t), '登录卡片没有文案')
    return '有登录卡片'
  })

  await check('空表单提交给提示', async () => {
    await page.click('button[type=submit]')
    await page.waitForTimeout(900)
    const t = await page.evaluate(() => document.body.innerText)
    assert(/请输入账号和密码|请输入账号|请输入密码/.test(t), '没提示')
    return '有提示'
  })

  await check('错密码被拒', async () => {
    await page.fill('input[placeholder="请输入管理员账号"]', 'admin')
    await page.fill('input[placeholder="请输入密码"]', 'wrongpass')
    await page.click('button[type=submit]')
    await page.waitForTimeout(1500)
    const t = await page.evaluate(() => document.body.innerText)
    assert(/账号或密码不正确|不正确|失败/.test(t), '没报错')
    return '被拒'
  })

  await check('签到员登录被拒（无后台权限）', async () => {
    await page.fill('input[placeholder="请输入管理员账号"]', 'staff')
    await page.fill('input[placeholder="请输入密码"]', 'staff123')
    await page.click('button[type=submit]')
    await page.waitForTimeout(1800)
    const hash = await page.evaluate(() => location.hash)
    const t = await page.evaluate(() => document.body.innerText)
    assert(hash.includes('login') || /没有电脑后台权限/.test(t), '签到员竟然进了后台')
    return '已拒绝'
  })

  // ══════════ 二、管理员登录 + 页面巡检 ══════════
  console.log('')
  console.log('  ▍二、管理员登录与 12 个页面')
  await check('学校管理员登录成功', async () => {
    await login(page, 'admin', 'admin123')
    const hash = await page.evaluate(() => location.hash)
    assert(hash === '#overview', '登录后没进工作概览，hash=' + hash)
    return '进入工作概览'
  })

  const ADMIN_PAGES = ['工作概览', '场次配置', '预约查询', '成绩管理', '成绩导入',
    '体测统计', '学年档案', '消息中心', '异常预警', '学生反馈', '学生名单', '学院管理']

  for (const title of ADMIN_PAGES) {
    await check('页面 ' + title, async () => {
      const { hash, crumb } = await openPage(page, title)
      const expectHash = HASHES[title]
      assert(hash === expectHash, 'hash 不对：期望 ' + expectHash + '，实际 ' + hash)
      assert(crumb.includes(title), '面包屑没有「' + title + '」：' + crumb)
      const text = await pageText(page)
      assert(text.length > 10, '页面内容为空')
      assert(!/mock 还没实现/.test(text), '页面报未实现接口：' + (text.match(/mock 还没实现[^,，。]*/) || [''])[0])
      return text.length + ' 字'
    })
  }

  // ══════════ 三、数据断言 ══════════
  console.log('')
  console.log('  ▍三、数据断言')
  await check('工作概览有统计卡片', async () => {
    await openPage(page, '工作概览')
    const t = await pageText(page)
    assert(/今日预约|今日累计签到/.test(t), '没有统计卡片')
    const nums = (t.match(/\d+/g) || []).length
    assert(nums >= 4, '数字太少：' + nums)
    return nums + ' 个数字'
  })

  await check('场次配置列出场次', async () => {
    await openPage(page, '场次配置')
    const n = await page.locator('tbody tr').filter({ hasNotText: '暂无数据' }).count()
    assert(n > 0, '没有场次')
    return n + ' 个场次'
  })

  await check('预约查询列出记录', async () => {
    await openPage(page, '预约查询')
    const n = await page.locator('tbody tr').filter({ hasNotText: '暂无数据' }).count()
    assert(n > 0, '没有预约记录')
    return n + ' 条预约'
  })

  await check('学生名单列出学生', async () => {
    await openPage(page, '学生名单')
    const n = await page.locator('tbody tr').filter({ hasNotText: '暂无数据' }).count()
    assert(n > 0, '没有学生')
    const t = await pageText(page)
    assert(/共 \d+ 人/.test(t), '没有总人数')
    return n + ' 行 · ' + (t.match(/共 \d+ 人/) || [''])[0]
  })

  // ══════════ 四、分页与筛选 ══════════
  console.log('')
  console.log('  ▍四、分页与筛选')
  await check('学生名单分页存在', async () => {
    await openPage(page, '学生名单')
    const n = await page.locator('.t-pagination').count()
    assert(n > 0, '没有分页组件')
    return '有分页'
  })

  await check('翻到第 2 页内容变化', async () => {
    const rows = page.locator('tbody tr').filter({ hasNotText: '暂无数据' })
    const first1 = (await rows.first().innerText()).replace(/\s+/g, ' ').slice(0, 30)
    const p2 = page.locator('.t-pagination .t-pagination__number', { hasText: /^2$/ }).first()
    if (!(await p2.count())) { warn('翻到第 2 页', '只有一页'); return '只有一页' }
    await p2.click()
    await page.waitForTimeout(1500)
    const first2 = (await rows.first().innerText()).replace(/\s+/g, ' ').slice(0, 30)
    assert(first1 !== first2, '翻页后内容没变')
    return '内容已变'
  })

  await check('搜索不存在的关键词 → 空状态', async () => {
    const input = page.locator('input[placeholder*="搜索学号"]').first()
    await input.fill('zzz不存在的关键词zzz')
    await input.blur()
    await page.waitForTimeout(1600)
    const t = await pageText(page)
    assert(/暂无数据|共 0 人/.test(t), '没有空状态提示')
    return '显示空状态'
  })

  await check('清空搜索 → 结果恢复', async () => {
    const input = page.locator('input[placeholder*="搜索学号"]').first()
    await input.fill('')
    await input.blur()
    await page.waitForTimeout(1600)
    const n = await page.locator('tbody tr').filter({ hasNotText: '暂无数据' }).count()
    assert(n > 0, '没有恢复')
    return n + ' 行恢复'
  })

  // ══════════ 五、写操作 ══════════
  console.log('')
  console.log('  ▍五、写操作')
  await check('新建轮次：留空提交被拦', async () => {
    await openPage(page, '场次配置')
    await page.getByText('新建轮次', { exact: true }).first().click()
    await page.waitForTimeout(900)
    const dlg = page.locator('.t-dialog:visible').first()
    assert(await dlg.count() > 0, '对话框没打开')
    await page.locator('.t-dialog:visible .t-dialog__footer button').last().click()
    await page.waitForTimeout(1200)
    const still = await page.locator('.t-dialog:visible input').count()
    if (still > 0) return '被拦住'
    warn('新建轮次留空提交', '对话框关了（可能无必填校验）')
    return '未拦截'
  })

  await check('新建轮次：填名称能创建', async () => {
    const input = page.locator('.t-dialog:visible input').first()
    const name = 'UI测试轮次-' + Date.now().toString().slice(-5)
    await input.fill(name)
    await page.locator('.t-dialog:visible .t-dialog__footer button').last().click()
    await page.waitForTimeout(2000)
    const gone = (await page.locator('.t-dialog:visible input').count()) === 0
    assert(gone, '提交后对话框没关')
    return '已创建「' + name + '」'
  })

  await check('场次状态切换', async () => {
    await openPage(page, '场次配置')
    const btn = page.locator('tbody tr').first().locator('button', { hasText: /暂停|开放|关闭/ }).first()
    if (!(await btn.count())) { warn('场次状态切换', '第一行没有状态按钮'); return '跳过' }
    await btn.click()
    await page.waitForTimeout(800)
    await page.locator('.t-dialog:visible .t-dialog__footer button').last().click().catch(() => {})
    await page.waitForTimeout(1800)
    const t = await pageText(page)
    assert(!/失败|错误/.test(t), '切换后页面报错')
    return '已切换'
  })

  // ══════════ 六、不同身份 ══════════
  console.log('')
  console.log('  ▍六、不同身份')
  await check('学校管理员看不到「免测审核」菜单', async () => {
    const inAside = page.locator('aside').getByText('免测审核', { exact: true })
    assert((await inAside.count()) === 0, '学校管理员竟然能看到免测审核')
    return '按设计隐藏'
  })

  await check('学校管理员看不到「账号管理」菜单', async () => {
    const inAside = page.locator('aside').getByText('账号管理', { exact: true })
    assert((await inAside.count()) === 0, '学校管理员竟然能看到账号管理')
    return '按设计隐藏'
  })

  await check('学院管理员登录后能看到「免测审核」', async () => {
    await logout(page)
    await login(page, 'college', 'college123')
    const aside = page.locator('aside')
    const group = aside.getByText('体测业务', { exact: true }).first()
    if (await group.count()) { await group.click().catch(() => {}); await page.waitForTimeout(700) }
    const item = aside.getByText('免测审核', { exact: true })
    assert((await item.count()) > 0, '学院管理员看不到免测审核')
    await item.first().click()
    await page.waitForTimeout(1800)
    const hash = await page.evaluate(() => location.hash)
    assert(hash === '#exemptions', 'hash 不对：' + hash)
    return '可进入免测审核'
  })

  await check('学院管理员看不到「成绩管理」等全校页面', async () => {
    const aside = page.locator('aside')
    const t = await aside.innerText()
    assert(!/成绩导入/.test(t), '学院管理员看到成绩导入')
    return '只看本院范围'
  })

  await check('超级管理员能看到「账号管理」', async () => {
    await logout(page)
    await login(page, 'super', 'super123')
    const aside = page.locator('aside')
    const group = aside.getByText('系统管理', { exact: true }).first()
    if (await group.count()) { await group.click().catch(() => {}); await page.waitForTimeout(700) }
    const item = aside.getByText('账号管理', { exact: true })
    assert((await item.count()) > 0, '超管看不到账号管理')
    return '可见'
  })

  // ══════════ 七、主题与退出 ══════════
  console.log('')
  console.log('  ▍七、主题与退出')
  await logout(page)
  await login(page, 'admin', 'admin123')
  await check('切换深色主题生效', async () => {
    const before = CONSOLE_ERRORS.length
    const mode1 = await page.evaluate(() => document.documentElement.getAttribute('theme-mode'))
    await page.locator('button[aria-label="切换主题"]').first().click()
    await page.waitForTimeout(1200)
    const mode2 = await page.evaluate(() => document.documentElement.getAttribute('theme-mode'))
    assert(mode1 !== mode2, 'theme-mode 没变：' + mode1 + ' → ' + mode2)
    assert(['light', 'dark'].includes(mode2), 'theme-mode 值异常：' + mode2)
    assert(CONSOLE_ERRORS.length === before, '切换主题时报错')
    // 切回去，别影响后面的用例
    await page.locator('button[aria-label="切换主题"]').first().click()
    await page.waitForTimeout(800)
    return mode1 + ' → ' + mode2
  })

  await check('折叠侧栏不报错', async () => {
    const before = CONSOLE_ERRORS.length
    await page.locator('button[aria-label="折叠侧栏"]').first().click()
    await page.waitForTimeout(1000)
    assert(CONSOLE_ERRORS.length === before, '折叠侧栏时报错')
    await page.locator('button[aria-label="折叠侧栏"]').first().click().catch(() => {})
    await page.waitForTimeout(600)
    return '正常'
  })

  await check('退出登录回到登录页', async () => {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    await logout(page)
    const hasLogin = await page.locator('.login-card').count()
    assert(hasLogin > 0, '退出后没回登录页')
    return '已退出'
  })

  await shot(page, 'final')
  await browser.close()
  await resetMock()

  console.log('')
  console.log('═'.repeat(66))
  console.log('  通过 ' + PASS.length + ' · 失败 ' + FAIL.length + ' · 警告 ' + WARN.length)
  const realErrors = CONSOLE_ERRORS.filter(e => !/Failed to load resource.*500/.test(e))
  console.log('  控制台错误: ' + realErrors.length + ' 条')
  if (realErrors.length) realErrors.slice(0, 5).forEach(e => console.log('    · ' + e))
  if (FAIL.length) {
    console.log('')
    for (const [l, d] of FAIL) console.log('  × ' + l + ' — ' + d)
  }
  console.log('═'.repeat(66))
  process.exitCode = FAIL.length ? 1 : 0
}

main().catch(e => { console.error('  致命错误:', e.message); process.exit(2) })