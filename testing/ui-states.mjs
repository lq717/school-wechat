// 管理端界面状态测试：加载 / 空 / 错误 / 抽屉 / 分页 / 小屏 / 中文排版。
//
// 与 ui-test.mjs 的分工：
//   ui-test.mjs   逐个点开 8 个页面，收集控制台报错 + 截图，偏「能不能用」
//   本文件        针对免测审核页做精确的状态断言，偏「状态对不对」
//
// 前端用 route 拦截后端，不需要 mock 服务器（8787），只需要 admin-web dev server。
//
// 用法：
//   cd admin-web && npm run dev          # 另开一个终端
//   node testing/ui-states.mjs

import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const BASE = process.argv[2] || 'http://127.0.0.1:5173'
const API = 'http://127.0.0.1:3100'   // 假后端地址，请求全部被 route 拦截

const requireFromAdminWeb = createRequire(path.join(ROOT, 'admin-web/package.json'))
const { chromium } = requireFromAdminWeb('playwright')

const PASS = []
const FAIL = []
const WARN = []
const ok = (label, detail = '') => {
  PASS.push(label)
  console.log(`  √ ${label}${detail ? ' — ' + detail : ''}`)
}
const bad = (label, message) => {
  FAIL.push([label, message])
  console.log(`  × ${label} — ${message}`)
}
const note = (label, message = '') => {
  WARN.push([label, message])
  console.log(`  · ${label}${message ? ' — ' + message : ''}`)
}
const check = (label, condition, detail = '') => {
  if (condition) ok(label, detail)
  else bad(label, detail || '断言失败')
}

const session = {
  accessToken: 'token', refreshToken: 'refresh', expiresAt: Date.now() + 3600_000,
  roles: ['administrator'], student: null,
}

const row = index => ({
  id: `app-${index}`,
  studentName: `学生${index}`,
  studentNo: `20230${String(index).padStart(3, '0')}`,
  college: '体育学院', className: '体教2101',
  roundName: '秋季体测', academicYear: '2026—2027',
  reasonText: '膝关节损伤', status: 'pending', statusText: '待审核',
  reviewReason: '', submittedAt: '2026-12-06T09:00:00.000Z', version: 1,
  attachments: [{ id: `f-${index}`, fileName: `诊断证明${index}.pdf`, sizeBytes: 204800, kind: 'pdf' }],
})

/** 装上后端 mock；exemption 决定免测页的响应行为 */
async function mockBackend(page, exemption) {
  await page.route(`${API}/auth`, async route => {
    const body = route.request().postDataJSON()
    if (body.action === 'login') return route.fulfill({ json: { success: true, data: session } })
    if (body.action === 'getSession') {
      return route.fulfill({ json: { success: true, data: { roles: ['administrator'], student: null } } })
    }
    return route.fulfill({ json: { success: true, data: null } })
  })
  await page.route(`${API}/admin`, async route => {
    const body = route.request().postDataJSON()
    if (body.action === 'getOverview') {
      return route.fulfill({
        json: { success: true, data: { day: '2026-12-06', booked: 0, signed: 0, pending: 0, pendingBatches: 0, sessions: [], colleges: [] } },
      })
    }
    return exemption(body, route)
  })
}

async function enterExemptions(page) {
  await page.goto(BASE)
  await page.getByPlaceholder('请输入管理员账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Campus@2026init')
  await page.getByRole('button', { name: '登录' }).click()
  await page.getByText('免测审核', { exact: true }).first().click()
}

const emptyPage = { items: [], total: 0, page: 1, pageSize: 20, pendingTotal: 0 }

// ─────────── 1. 加载中不误显示空态 ───────────
async function caseLoading(browser) {
  console.log('')
  console.log('  ▍加载态')
  const page = await browser.newPage()
  try {
    await mockBackend(page, async (body, route) => {
      if (body.action === 'getExemptionPage') {
        await new Promise(r => setTimeout(r, 900))
        return route.fulfill({ json: { success: true, data: emptyPage } })
      }
      return route.fulfill({ json: { success: true, data: { items: [], total: 0 } } })
    })
    await enterExemptions(page)
    await page.waitForTimeout(300)
    const emptyVisibleDuringLoad = await page.getByText('没有符合条件的申请').isVisible().catch(() => false)
    check('加载中不显示空态', !emptyVisibleDuringLoad)
    await page.getByText('没有符合条件的申请').waitFor({ state: 'visible', timeout: 5000 })
    check('响应后显示空态', true)
  } catch (e) {
    bad('加载态', e.message)
  } finally {
    await page.close()
  }
}

// ─────────── 2. 空状态文案 ───────────
async function caseEmpty(browser) {
  console.log('')
  console.log('  ▍空状态')
  const page = await browser.newPage()
  try {
    await mockBackend(page, async (body, route) => {
      if (body.action === 'getExemptionPage') return route.fulfill({ json: { success: true, data: emptyPage } })
      return route.fulfill({ json: { success: true, data: { items: [], total: 0 } } })
    })
    await enterExemptions(page)
    await page.getByText('没有符合条件的申请').waitFor({ state: 'visible', timeout: 10000 })
    ok('空列表显示「没有符合条件的申请」')
  } catch (e) {
    bad('空状态', e.message)
  } finally {
    await page.close()
  }
}

// ─────────── 3. 错误提示 + 重试 ───────────
async function caseError(browser) {
  console.log('')
  console.log('  ▍错误态')
  const page = await browser.newPage()
  let calls = 0
  try {
    await mockBackend(page, async (body, route) => {
      if (body.action === 'getExemptionPage') {
        calls++
        if (calls === 1) {
          return route.fulfill({ json: { success: false, error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用' } } })
        }
        return route.fulfill({ json: { success: true, data: { items: [row(1)], total: 1, page: 1, pageSize: 20, pendingTotal: 1 } } })
      }
      return route.fulfill({ json: { success: true, data: { items: [], total: 0 } } })
    })
    await enterExemptions(page)
    await page.getByText('服务暂时不可用').waitFor({ state: 'visible', timeout: 10000 })
    ok('接口报错时显示错误提示')

    await page.getByRole('button', { name: '刷新' }).first().click()
    await page.getByText('学生1').waitFor({ state: 'visible', timeout: 10000 })
    ok('点刷新后恢复正常数据')
  } catch (e) {
    bad('错误态', e.message)
  } finally {
    await page.close()
  }
}

// ─────────── 4. 抽屉附件预览 ───────────
async function caseDrawer(browser) {
  console.log('')
  console.log('  ▍抽屉预览')
  const page = await browser.newPage()
  try {
    await mockBackend(page, async (body, route) => {
      if (body.action === 'getExemptionPage') {
        return route.fulfill({ json: { success: true, data: { items: [row(1)], total: 1, page: 1, pageSize: 20, pendingTotal: 1 } } })
      }
      if (body.action === 'getExemptionDetail') {
        return route.fulfill({
          json: {
            success: true,
            data: { ...row(1), attachments: [{ id: 'f1', fileName: '诊断证明.pdf', sizeBytes: 204800, kind: 'pdf', url: 'http://127.0.0.1:9/fake.pdf' }] },
          },
        })
      }
      return route.fulfill({ json: { success: true, data: { items: [], total: 0 } } })
    })
    await enterExemptions(page)
    await page.getByText('学生1').waitFor({ state: 'visible', timeout: 10000 })
    await page.getByRole('button', { name: '查看材料' }).first().click()
    await page.getByText('免测申请材料').waitFor({ state: 'visible', timeout: 10000 })
    ok('点「查看材料」打开抽屉')
    await page.getByText('诊断证明.pdf').waitFor({ state: 'visible', timeout: 5000 })
    ok('抽屉内显示附件名称')
    const link = page.getByRole('link', { name: '打开' })
    check('附件带「打开」链接', await link.isVisible())
  } catch (e) {
    bad('抽屉预览', e.message)
  } finally {
    await page.close()
  }
}

// ─────────── 5. 分页 ───────────
async function casePagination(browser) {
  console.log('')
  console.log('  ▍分页')
  const page = await browser.newPage()
  const requests = []
  try {
    await mockBackend(page, async (body, route) => {
      if (body.action === 'getExemptionPage') {
        const pageNo = Number((body.args && body.args[0] && body.args[0].page) || 1)
        requests.push(pageNo)
        const start = (pageNo - 1) * 20 + 1
        const items = Array.from({ length: pageNo === 1 ? 20 : 5 }, (_, i) => row(start + i))
        return route.fulfill({ json: { success: true, data: { items, total: 25, page: pageNo, pageSize: 20, pendingTotal: 25 } } })
      }
      return route.fulfill({ json: { success: true, data: { items: [], total: 0 } } })
    })
    await enterExemptions(page)
    await page.locator('.t-pagination').waitFor({ state: 'visible', timeout: 10000 })
    ok('超过一页时显示分页')

    await page.locator('.t-pagination').getByText('2', { exact: true }).click()
    const deadline = Date.now() + 8000
    while (!requests.includes(2) && Date.now() < deadline) await page.waitForTimeout(200)
    check('翻页请求第二页', requests.includes(2), `请求页码: ${requests.join(',')}`)
    await page.getByText('学生21').waitFor({ state: 'visible', timeout: 5000 })
    ok('第二页数据正确（学生21）')
  } catch (e) {
    bad('分页', e.message)
  } finally {
    await page.close()
  }
}

// ─────────── 6. 待审计数徽标 ───────────
async function caseBadge(browser) {
  console.log('')
  console.log('  ▍待审计数')
  const page = await browser.newPage()
  try {
    await mockBackend(page, async (body, route) => {
      if (body.action === 'getExemptionPage') {
        return route.fulfill({ json: { success: true, data: { items: [row(1)], total: 1, page: 1, pageSize: 20, pendingTotal: 3 } } })
      }
      return route.fulfill({ json: { success: true, data: { items: [], total: 0 } } })
    })
    await enterExemptions(page)
    await page.getByText('待审核 3 条').waitFor({ state: 'visible', timeout: 10000 })
    ok('徽标按 pendingTotal 显示「待审核 3 条」')
  } catch (e) {
    bad('待审计数', e.message)
  } finally {
    await page.close()
  }
}

// ─────────── 7. 小屏无横向滚动 ───────────
async function caseSmallScreen(browser) {
  console.log('')
  console.log('  ▍小屏适配')
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  try {
    await mockBackend(page, async (body, route) => {
      if (body.action === 'getExemptionPage') {
        return route.fulfill({ json: { success: true, data: { items: [row(1)], total: 1, page: 1, pageSize: 20, pendingTotal: 1 } } })
      }
      return route.fulfill({ json: { success: true, data: { items: [], total: 0 } } })
    })
    await enterExemptions(page)
    await page.getByText('学生1').waitFor({ state: 'visible', timeout: 10000 })
    const size = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    check('1280px 下无横向滚动', size.scrollWidth <= size.clientWidth + 1,
      `scrollWidth=${size.scrollWidth} clientWidth=${size.clientWidth}`)
  } catch (e) {
    bad('小屏适配', e.message)
  } finally {
    await page.close()
  }
}

// ─────────── 8. 中文排版 ───────────
async function caseChinese(browser) {
  console.log('')
  console.log('  ▍中文排版')
  const page = await browser.newPage()
  try {
    await mockBackend(page, async (body, route) => {
      if (body.action === 'getExemptionPage') {
        return route.fulfill({ json: { success: true, data: { items: [row(1)], total: 1, page: 1, pageSize: 20, pendingTotal: 1 } } })
      }
      return route.fulfill({ json: { success: true, data: { items: [], total: 0 } } })
    })
    await enterExemptions(page)
    await page.getByText('学生1').waitFor({ state: 'visible', timeout: 10000 })

    const keywords = ['免测审核', '学生', '学院 / 班级', '体测轮次', '申请原因', '状态', '操作']
    const missing = []
    for (const kw of keywords) {
      const visible = await page.getByText(kw).first().isVisible().catch(() => false)
      if (!visible) missing.push(kw)
    }
    check('关键文案均为中文', missing.length === 0, missing.length ? '缺失: ' + missing.join('、') : '7 项齐全')

    const bodyText = await page.locator('body').innerText()
    const junk = bodyText.match(/undefined|null|NaN|\{\{|\}\}/g)
    check('无占位符残留', !junk, junk ? junk.slice(0, 5).join(',') : '')
  } catch (e) {
    bad('中文排版', e.message)
  } finally {
    await page.close()
  }
}

// ─────────── 主流程 ───────────
async function main() {
  console.log('')
  console.log('════ 管理端界面状态测试 ════')
  console.log('  前端:', BASE)
  console.log('  说明: 只需 admin-web dev server，后端全部 route 拦截')
  console.log('')

  // 前置检查：dev server 是否在跑
  try {
    const res = await fetch(BASE).catch(() => null)
    if (!res || !res.ok) throw new Error('无法访问 ' + BASE)
  } catch {
    console.log('  × 前端未启动')
    console.log('')
    console.log('  先执行：cd admin-web && npm run dev')
    console.log('  再运行：node testing/ui-states.mjs')
    console.log('')
    process.exit(2)
  }

  const browser = await chromium.launch()
  try {
    await caseLoading(browser)
    await caseEmpty(browser)
    await caseError(browser)
    await caseDrawer(browser)
    await casePagination(browser)
    await caseBadge(browser)
    await caseSmallScreen(browser)
    await caseChinese(browser)
  } finally {
    await browser.close()
  }

  console.log('')
  console.log('═'.repeat(66))
  console.log(`  通过 ${PASS.length} 项 · 失败 ${FAIL.length} 项${WARN.length ? ' · 跳过 ' + WARN.length : ''}`)
  if (FAIL.length) {
    console.log('')
    for (const [label, msg] of FAIL) console.log(`  × ${label} — ${msg}`)
  }
  console.log('═'.repeat(66))
  process.exit(FAIL.length ? 1 : 0)
}

main().catch(e => {
  console.error('  致命错误:', e)
  process.exit(2)
})
