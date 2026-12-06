// admin-web 真实浏览器 UI 冒烟测试
// 用法：node ui-test.mjs [baseUrl]
// 前置：mock 后端已起（8787）、admin-web dev server 已起（5173）
//
// 做的事：
//   ① 登录页渲染 + 空表单 + 错密码 + 无后台权限账号
//   ② 管理员登录，逐个点开 8 个页面，收集控制台报错 + 截图
//   ③ 校验关键数据（场次、学生、批次、免测待审）
//   ④ 走一遍写操作（免测审核弹窗）
//   ⑤ 深色主题 / 侧栏折叠 / 刷新 不报错
//   ⑥ 退出登录

import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

// playwright 装在 admin-web 的 node_modules 里，这里显式指定解析根
const requireFromAdminWeb = createRequire('E:/C++/school-wechat/admin-web/package.json')
const { chromium } = requireFromAdminWeb('playwright')

const BASE = process.argv[2] || 'http://127.0.0.1:5173'
const BACKEND = process.env.MOCK_BASE || 'http://127.0.0.1:8787'
const SHOT = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), 'screenshots')
const SHOT_DIR = process.platform === 'win32'
  ? path.join('E:\\C++\\mock-backend', 'screenshots')
  : SHOT
fs.mkdirSync(SHOT_DIR, { recursive: true })

const PASS = []
const FAIL = []
const WARN = []
const CONSOLE_ERRORS = []
let shotIndex = 0

async function shot(page, name) {
  shotIndex++
  const file = path.join(SHOT_DIR, `${String(shotIndex).padStart(2, '0')}_${name}.png`)
  await page.screenshot({ path: file, fullPage: true })
  return file
}

async function check(label, fn) {
  try {
    const detail = await fn()
    PASS.push(label)
    console.log(`  √ ${label}${detail ? ' — ' + detail : ''}`)
    return true
  } catch (e) {
    FAIL.push([label, e.message])
    console.log(`  × ${label} — ${e.message}`)
    return false
  }
}

const assert = (cond, msg) => { if (!cond) throw new Error(msg) }

async function resetMock() {
  try {
    const r = await fetch(BACKEND + '/_mock', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reset', args: [] }),
    })
    return (await r.json()).success === true
  } catch { return false }
}



// ─────────────────────── 安全闸 ───────────────────────
// 这个测试会执行真实写操作：
//   发布成绩、审核免测申请、新建轮次、切换场次状态
// 所以只允许对本地 mock 跑。指向云端时直接拒绝，防止误改线上数据。
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '0.0.0.0']
function assertLocalTarget() {
  const target = process.env.MOCK_BASE || BACKEND
  let host = ''
  try { host = new URL(target).hostname } catch { host = '' }
  const isLocal = LOCAL_HOSTS.includes(host)
  if (!isLocal) {
    console.log('')
    console.log('  ⛔ 安全闸拦住了这次运行')
    console.log('')
    console.log('  这个测试会做真实写操作（发布成绩/审核免测/建轮次/改场次），')
    console.log('  当前目标是远端：' + target)
    console.log('')
    console.log('  要跑只能：')
    console.log('    · MOCK_BASE=http://127.0.0.1:8787 node ui-test.mjs   （打本地 mock）')
    console.log('    · 或确认要改云端数据时加 FORCE=1 环境变量')
    console.log('')
    if (process.env.FORCE !== '1') process.exit(3)
    console.log('  （FORCE=1，继续）')
  }
}

async function main() {
  assertLocalTarget()
  await resetMock()
  const browser = await chromium.launch()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()

  page.on('console', m => {
    if (m.type() === 'error') {
      const t = m.text()
      // 忽略 favicon 之类的噪音
      if (/favicon|DevTools|Download the Vue/i.test(t)) return
      CONSOLE_ERRORS.push(`[console] ${t.slice(0, 220)}`)
    }
  })
  page.on('pageerror', e => CONSOLE_ERRORS.push(`[pageerror] ${String(e).slice(0, 220)}`))

  console.log('')
  console.log('════ admin-web UI 冒烟测试 ════')
  console.log('  地址:', BASE)
  console.log('')

  // ─────────── ① 登录页 ───────────
  console.log('  ▍登录页')
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.login-card', { timeout: 20000 })

  await check('登录页渲染', async () => {
    const h1 = await page.textContent('h1')
    assert(h1.includes('管理平台登录'), `标题是「${h1}」`)
    return h1.trim()
  })
  await shot(page, 'login')

  await check('空表单提交给提示', async () => {
    await page.click('button[type=submit]')
    await page.waitForTimeout(400)
    const alert = await page.$('.t-alert')
    assert(alert, '没有出现提示')
    const t = (await page.textContent('.t-alert')).trim()
    assert(/请输入/.test(t), `提示是「${t}」`)
    return t
  })

  await check('错密码被拒', async () => {
    await page.fill('input[placeholder="请输入管理员账号"]', 'admin')
    await page.fill('input[placeholder="请输入密码"]', 'wrongpass')
    await page.click('button[type=submit]')
    await page.waitForSelector('.t-alert', { timeout: 10000 })
    const t = (await page.textContent('.t-alert')).trim()
    assert(/不正确|失败/.test(t), `提示是「${t}」`)
    return t
  })
  await shot(page, 'login_error')

  await check('签到员登录被拒（无后台权限）', async () => {
    await page.fill('input[placeholder="请输入管理员账号"]', 'staff')
    await page.fill('input[placeholder="请输入密码"]', 'staff123')
    await page.click('button[type=submit]')
    await page.waitForTimeout(1800)
    const t = await page.textContent('.login-card')
    assert(/没有电脑后台权限/.test(t), '没提示无权限')
    return '已拒绝'
  })

  await check('学生登录被拒（无后台权限）', async () => {
    await page.fill('input[placeholder="请输入管理员账号"]', 'student')
    await page.fill('input[placeholder="请输入密码"]', 'student123')
    await page.click('button[type=submit]')
    await page.waitForTimeout(1800)
    const t = await page.textContent('.login-card')
    assert(/没有电脑后台权限/.test(t), '没提示无权限')
    return '已拒绝'
  })

  // ─────────── ② 管理员登录 ───────────
  console.log('')
  console.log('  ▍管理员登录与页面巡检')
  await page.fill('input[placeholder="请输入管理员账号"]', 'admin')
  await page.fill('input[placeholder="请输入密码"]', 'admin123')
  await page.click('button[type=submit]')
  await page.waitForSelector('.sidebar', { timeout: 20000 })
  await page.waitForTimeout(1500)

  await check('登录成功进入工作台', async () => {
    assert(page.url().includes('overview'), `hash 是 ${page.url()}`)
    return 'overview'
  })

  await check('工作概览显示了统计数据', async () => {
    const text = await page.textContent('main')
    const nums = text.match(/\d+/g) || []
    assert(nums.length >= 5, `只有 ${nums.length} 个数字`)
    return `${nums.length} 个数字`
  })
  await shot(page, 'overview')

  const PAGES = [
    ['场次配置', 'sessions'],
    ['预约查询', 'bookings'],
    ['学生名单', 'students'],
    ['成绩管理', 'results'],
    ['成绩导入', 'import'],
    ['免测审核', 'exemptions'],
    ['账号管理', 'accounts'],
    ['工作概览', 'overview'],
  ]

  for (const [title, id] of PAGES) {
    const before = CONSOLE_ERRORS.length
    await page.click(`.t-menu__item:has-text("${title}")`)
    await page.waitForTimeout(1500)
    await check(`页面 ${title}`, async () => {
      assert(page.url().includes('#' + id), `hash 不对: ${page.url()}`)
      const errs = CONSOLE_ERRORS.length - before
      assert(errs === 0, `新增 ${errs} 条控制台错误：${CONSOLE_ERRORS[before] || ''}`)
      const body = await page.textContent('main')
      assert(body.trim().length > 20, '主内容区是空的')
      return `内容 ${body.trim().length} 字`
    })
    await shot(page, id)
  }

  // ─────────── ③ 数据断言 ───────────
  console.log('')
  console.log('  ▍数据断言')

  await page.click('.t-menu__item:has-text("学生名单")')
  await page.waitForTimeout(1500)
  await check('学生名单能列出学生', async () => {
    const body = await page.textContent('main')
    assert(/王佳欣|张伟|李娜/.test(body), '没看到种子学生姓名')
    assert(/40/.test(body), '没看到总数 40')
    return '有姓名 + 总数'
  })

  await closeDrawer()
  await page.click('.t-menu__item:has-text("场次配置")')
  await page.waitForTimeout(1500)
  await check('场次配置列出种子场次', async () => {
    const body = await page.textContent('main')
    assert(/第 \d 场体测/.test(body), '没看到种子场次')
    const n = (body.match(/第 \d 场体测/g) || []).length
    assert(n >= 6, `只看到 ${n} 个场次`)
    return `${n} 个场次`
  })

  await closeDrawer()
  await page.click('.t-menu__item:has-text("成绩管理")')
  await page.waitForTimeout(1500)
  await check('成绩管理有批次', async () => {
    const body = await page.textContent('main')
    assert(/体测|批次|补测/.test(body), '没看到批次名')
    return '有批次'
  })

  await page.click('.t-menu__item:has-text("免测审核")')
  await page.waitForTimeout(1500)
  await check('免测审核列出申请', async () => {
    const body = await page.textContent('main')
    assert(/待审核|已通过|已驳回/.test(body), '没看到申请状态')
    return '有状态'
  })

  // ─────────── ④ 写操作（真实提交）───────────
  console.log('')
  console.log('  ▍写操作（真实提交，不是只看弹窗）')

  async function closeDrawer() {
    for (let i = 0; i < 6; i++) {
      const open = page.locator('.t-drawer--open')
      if (await open.count() === 0) return true
      const closeBtn = page.locator('.t-drawer--open .t-drawer__close-btn').first()
      if (await closeBtn.count()) {
        await closeBtn.click({ force: true }).catch(() => {})
      } else {
        await page.keyboard.press('Escape')
      }
      await page.waitForTimeout(500)
    }
    return (await page.locator('.t-drawer--open').count()) === 0
  }

  async function clickDialogBtn(text) {
    const btn = page.locator('.t-dialog:visible .t-dialog__footer button', { hasText: text }).first()
    await btn.click({ timeout: 10000 })
  }

  async function dialogGone(sel = '.t-dialog', timeout = 10000) {
    const t0 = Date.now()
    while (Date.now() - t0 < timeout) {
      const n = await page.locator(sel + ':visible').count()
      if (n === 0) return true
      await page.waitForTimeout(150)
    }
    return false
  }

  // ── A. 免测审核：完整走一遍「通过」──
  await page.click('.t-menu__item:has-text("免测审核")')
  await page.waitForTimeout(1500)
  {
    // 待审核列表的行数（用真实表格行数，不数字符串出现次数）
    const pendingRowsBefore = await page.locator('main tbody tr').count()

    const viewBtn = page.locator('main button', { hasText: '查看材料' }).first()
    if (await viewBtn.count()) {
      await viewBtn.click()
      await page.waitForTimeout(900)

      await check('免测审核：能打开详情抽屉', async () => {
        const drawer = page.locator('.t-drawer--open')
        assert(await drawer.count() > 0, '抽屉没打开')
        const t = await drawer.first().textContent()
        assert(t.trim().length > 20, '抽屉内容为空')
        return t.trim().length + ' 字'
      })
      await shot(page, 'exempt_drawer')

      // 抽屉里点「通过」
      await page.locator('.t-drawer--open button', { hasText: '通过' }).first().click()
      await page.waitForTimeout(700)

      await check('免测审核：点「通过」弹出审核框', async () => {
        const hasTextarea = await page.locator('.t-dialog:visible textarea').count()
        assert(hasTextarea > 0, '审核框里没有意见输入框')
        return '有意见输入框'
      })

      // 不填意见直接提交 → 应该被拦住
      await page.locator('.t-dialog:visible .t-dialog__footer button', { hasText: '确认通过' }).click()
      await page.waitForTimeout(900)
      await check('免测审核：不填意见不能提交', async () => {
        const stillOpen = await page.locator('.t-dialog:visible textarea').count()
        assert(stillOpen > 0, '没填意见竟然提交成功了')
        return '被拦住了'
      })

      // 填意见再提交
      await page.fill('.t-dialog:visible textarea', '材料齐全，同意本次免测认定')
      await page.locator('.t-dialog:visible .t-dialog__footer button', { hasText: '确认通过' }).click()
      await page.waitForTimeout(2000)

      await check('免测审核：填意见后提交成功', async () => {
        const gone = await dialogGone('.t-dialog:visible textarea')
        assert(gone, '提交后审核框没关闭')
        return '已提交'
      })
      await shot(page, 'exempt_approved')

      // 抽屉要手动关掉，否则它的遮罩会挡住后面的点击
      await closeDrawer()

      // 切到「已通过」确认状态变了
      await page.locator('main button, main .t-radio-button', { hasText: '已通过' }).first().click()
      await page.waitForTimeout(1500)
      await check('免测审核：已通过列表里能看到', async () => {
        const body = await page.textContent('main')
        assert(/已通过/.test(body), '没有"已通过"标记')
        const after = (body.match(/已通过/g) || []).length
        return '已通过出现 ' + after + ' 次'
      })
      // 切回待审核，确认少了一条
      await page.locator('main button, main .t-radio-button', { hasText: '待审核' }).first().click()
      await page.waitForTimeout(1500)
      await check('免测审核：待审核条目真的少了一条', async () => {
        const pendingRowsAfter = await page.locator('main tbody tr').count()
        assert(pendingRowsAfter === pendingRowsBefore - 1,
          '待审核行数应该从 ' + pendingRowsBefore + ' 变成 ' + (pendingRowsBefore - 1)
          + '，实际是 ' + pendingRowsAfter)
        return '待审核 ' + pendingRowsBefore + ' → ' + pendingRowsAfter + ' 条'
      })
    } else {
      WARN.push('免测审核没有可审核的申请，跳过')
      console.log('  ⚠ 没有待审核申请，跳过免测写操作')
    }
  }

  // ── B. 成绩管理：发布批次 ──
  await page.click('.t-menu__item:has-text("成绩管理")')
  await page.waitForTimeout(1500)
  {
    const pubBtn = page.locator('main button', { hasText: '发布成绩' }).first()
    if (await pubBtn.count()) {
      const before = (await page.textContent('main')).match(/未发布/g) || []
      await pubBtn.click()
      await page.waitForTimeout(800)
      await check('成绩管理：点「发布成绩」弹出确认框', async () => {
        const t = await page.textContent('.t-dialog:visible')
        assert(/发布/.test(t), '弹窗内容不对')
        return t.replace(/\s+/g, ' ').trim().slice(0, 40)
      })
      await shot(page, 'publish_dialog')

      await clickDialogBtn('确认')
      await page.waitForTimeout(2200)
      await check('成绩管理：确认后发布成功', async () => {
        const gone = await dialogGone('.t-dialog')
        assert(gone, '确认后弹窗没关闭')
        const after = (await page.textContent('main')).match(/未发布/g) || []
        assert(after.length < before.length,
          '未发布数量没减少（之前 ' + before.length + ' 现在 ' + after.length + '）')
        return '未发布 ' + before.length + ' → ' + after.length
      })
      await shot(page, 'published')
    } else {
      WARN.push('没有未发布的批次，跳过发布测试')
      console.log('  ⚠ 没有未发布批次，跳过')
    }
  }

  // ── C. 场次配置：新建轮次（对话框提交）──
  await page.click('.t-menu__item:has-text("场次配置")')
  await page.waitForTimeout(1500)
  {
    const roundBtn = page.locator('main button', { hasText: '新建轮次' }).first()
    if (await roundBtn.count()) {
      await roundBtn.click()
      await page.waitForTimeout(800)
      await check('场次配置：能打开「新建轮次」对话框', async () => {
        const n = await page.locator('.t-dialog:visible input').count()
        assert(n > 0, '对话框里没有输入框')
        return n + ' 个输入框'
      })
      const nameInput = page.locator('.t-dialog:visible input').first()
      const roundName = '契约测试轮次-' + Date.now().toString().slice(-5)
      await nameInput.fill(roundName)
      await clickDialogBtn('确认')
      await page.waitForTimeout(2000)
      await check('场次配置：新建轮次提交成功', async () => {
        const gone = await dialogGone('.t-dialog')
        assert(gone, '提交后对话框没关闭')
        return '已创建「' + roundName + '」'
      })
    } else {
      WARN.push('没有「新建轮次」按钮')
      console.log('  ⚠ 没有新建轮次按钮，跳过')
    }
  }

  // ── D. 场次状态切换：暂停 → 恢复 ──
  {
    const pauseBtn = page.locator('main button', { hasText: '暂停' }).first()
    if (await pauseBtn.count()) {
      await pauseBtn.click()
      await page.waitForTimeout(800)
      await clickDialogBtn('确认')
      await page.waitForTimeout(2000)
      await check('场次配置：切换场次状态成功', async () => {
        const gone = await dialogGone('.t-dialog')
        assert(gone, '确认后弹窗没关闭')
        const body = await page.textContent('main')
        assert(/已暂停|暂停/.test(body), '页面上没有暂停标记')
        return '已切换'
      })
    } else {
      console.log('  ⚠ 没有可暂停的场次，跳过')
    }
  }

  // ── E. 账号管理：停用一个账号再恢复 ──
  await closeDrawer()
  await page.click('.t-menu__item:has-text("账号管理")')
  await page.waitForTimeout(1500)
  {
    const body = await page.textContent('main')
    await check('账号管理：页面列出账号', async () => {
      assert(/admin|super/.test(body), '没看到账号列表')
      return '有账号数据'
    })
  }

  // ─────────── ⑤ 主题 / 折叠 / 刷新 ───────────
  console.log('')
  console.log('  ▍主题与布局')

  const beforeTheme = CONSOLE_ERRORS.length
  await page.click('button[aria-label="切换主题"]')
  await page.waitForTimeout(900)
  await shot(page, 'dark_theme')
  await check('切换深色主题不报错', async () => {
    const errs = CONSOLE_ERRORS.length - beforeTheme
    assert(errs === 0, `新增 ${errs} 条错误`)
    return '0 错误'
  })
  await page.click('button[aria-label="切换主题"]')
  await page.waitForTimeout(600)

  const beforeCollapse = CONSOLE_ERRORS.length
  await page.click('button[aria-label="折叠侧栏"]')
  await page.waitForTimeout(900)
  await shot(page, 'collapsed')
  await check('折叠侧栏不报错', async () => {
    const errs = CONSOLE_ERRORS.length - beforeCollapse
    assert(errs === 0, `新增 ${errs} 条错误`)
    return '0 错误'
  })
  await page.click('button[aria-label="折叠侧栏"]')
  await page.waitForTimeout(500)

  const beforeRefresh = CONSOLE_ERRORS.length
  await page.click('button[aria-label="刷新当前页"]')
  await page.waitForTimeout(1800)
  await check('刷新当前页不报错', async () => {
    const errs = CONSOLE_ERRORS.length - beforeRefresh
    assert(errs === 0, `新增 ${errs} 条错误`)
    return '0 错误'
  })

  // ─────────── ⑥ 退出 ───────────
  console.log('')
  console.log('  ▍退出登录')
  await page.click('button:has-text("退出登录")')
  await page.waitForTimeout(1500)
  await check('退出后回到登录页', async () => {
    const hasLogin = await page.$('.login-card')
    assert(hasLogin, '没回到登录页')
    return '已退出'
  })

  await browser.close()

  // ─────────── 汇总 ───────────
  console.log('')
  console.log('═'.repeat(66))
  console.log(`  通过 ${PASS.length} 项 · 失败 ${FAIL.length} 项${WARN.length ? ' · 跳过 ' + WARN.length : ''}`)
  const uniq = [...new Set(CONSOLE_ERRORS)]
  if (uniq.length) {
    console.log('')
    console.log(`  ⚠ 控制台错误 ${uniq.length} 条（去重后）：`)
    for (const e of uniq.slice(0, 15)) console.log('     ' + e)
  } else {
    console.log('  控制台错误: 0 条')
  }
  if (FAIL.length) {
    console.log('')
    for (const [label, msg] of FAIL) console.log(`  × ${label} — ${msg}`)
  }
  console.log(`  截图目录: ${SHOT_DIR}`)
  console.log('═'.repeat(66))
  process.exit(FAIL.length ? 1 : 0)
}

main().catch(e => {
  console.error('  致命错误:', e)
  process.exit(2)
})