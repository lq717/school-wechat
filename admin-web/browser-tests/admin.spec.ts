import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { parseCsv } from '../../miniprogram/admin/services/csv'
async function openImport(page: Page) {
  await page.goto('/#import')
  await page.locator('.t-form input').nth(0).fill('浏览器回归批次')
  await page.locator('.t-form input').nth(1).fill('2026—2027')
}
test.beforeEach(async ({ page, request }, testInfo) => {
  await request.post(`http://127.0.0.1:${process.env.TEST_SQL_PORT || '5190'}/__reset`)
  if (testInfo.title.startsWith('登录')) return
  await page.goto('/#login')
  await page.getByPlaceholder('请输入管理员账号').fill('admin-test')
  await page.getByPlaceholder('请输入密码').fill('private-test-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '工作概览', exact: true }),
  ).toBeVisible()
})
const scoreCsv =
  '学号,姓名,性别,年级,身高,体重,肺活量,50米跑,坐位体前屈,立定跳远,力量,耐力跑\r\n2026001001,陈同学,男,1,172,62,3800,7.8,12,230,12,245'

test('免测审核本地服务识别操作并返回申请列表',async({page})=>{
 const result=page.waitForResponse(response=>response.url().endsWith('/admin')&&response.request().postDataJSON()?.action==='getExemptionPage')
 await page.locator('.sidebar').getByText('免测审核',{exact:true}).click()
 const body=await (await result).json()
 expect(body.success).toBe(true)
 expect(body.data.total).toBe(0)
 await expect(page.getByRole('heading',{name:'免测审核',exact:true})).toBeVisible()
 await expect(page.getByText('未知管理操作',{exact:true})).toHaveCount(0)
 await expect(page.getByText('没有符合条件的免测申请',{exact:true})).toBeVisible()
})

test('报表规划页面切换单项历年并下载真实多工作表XLSX模板',async({page})=>{
 test.setTimeout(60000)
 const calls:string[]=[]
 const chartErrors:string[]=[]
 page.on('pageerror',error=>chartErrors.push(error.message))
 page.on('request',r=>{if(r.method()==='POST'){const body=r.postDataJSON();if(body?.action==='getStatistics')calls.push(body.action)}})
 await page.locator('.sidebar').getByText('体测统计',{exact:true}).click()
 await expect(page.getByRole('heading',{name:'体测统计报表',exact:true})).toBeVisible()
 await expect(page.locator('.report-chart')).toHaveCount(5)
 await page.locator('.report-tabs .t-tabs__nav-item').filter({hasText:'单项分析'}).click()
 await expect(page.getByRole('heading',{name:'单项能力分析',exact:true})).toBeVisible()
 await expect(page.locator('.report-chart')).toHaveCount(3)
 await page.locator('.report-tabs .t-tabs__nav-item').filter({hasText:'历年对比'}).click()
 await expect(page.getByRole('heading',{name:'历年变化',exact:true})).toBeVisible()
 await expect(page.locator('.trend-summary')).toContainText('肺活量')
 await expect(page.locator('.report-chart')).toHaveCount(3)
 await page.getByText('同届学生跟踪',{exact:true}).click()
 await page.locator('.report-tabs .t-tabs__nav-item').filter({hasText:'学生明细'}).click()
 await expect(page.getByRole('heading',{name:'个人历年成绩明细',exact:true})).toBeVisible()
 const detailTable=page.locator('.detail-table')
 await expect(detailTable.locator('tbody tr')).toHaveCount(20)
 await expect(detailTable).toContainText('2026000001')
 await detailTable.locator('.t-pagination__number').filter({hasText:/^2$/}).click()
 await expect(detailTable).toContainText('2026000021')
 await expect(detailTable.locator('tbody tr')).toHaveCount(20)
 await page.getByRole('button',{name:'Excel 工作簿',exact:true}).click()
 const dialog=page.locator('.t-dialog:visible')
 await dialog.getByText('学生明细',{exact:false}).first().click()
 const download=page.waitForEvent('download');await dialog.getByRole('button',{name:'下载 XLSX 模板',exact:true}).click()
 const file=await download
 expect(file.suggestedFilename()).toBe('体测统计报表模板.xlsx')
 const {default:ExcelJS}=await import('exceljs'),workbook=new ExcelJS.Workbook()
 await workbook.xlsx.readFile((await file.path())!)
 expect(workbook.worksheets.map(s=>s.name)).toEqual(['统计说明','总体汇总','单项汇总','单项分布','历年对比','学生明细'])
 expect(workbook.getWorksheet('单项汇总')!.getRow(1).values).toContain('原始值中位数')
 expect(workbook.getWorksheet('总体汇总')!.rowCount).toBe(1)
 expect(calls).toEqual([])
 expect(chartErrors).toEqual([])
 await dialog.getByRole('button',{name:'取消',exact:true}).click()
 await page.locator('.report-tabs .t-tabs__nav-item').filter({hasText:'总体报表'}).click()
 await page.screenshot({path:'test-results/report-workspace.png',fullPage:true,animations:'disabled'})
})

test('学院管理新增编辑，场次使用TDesign多选学院年级并保存范围',async({page})=>{
 test.setTimeout(60000)
 await page.locator('.sidebar').getByText('学院管理',{exact:true}).click()
 await page.getByRole('button',{name:'新增学院',exact:true}).click()
 await page.getByPlaceholder('填写学院名称').fill('新设学院')
 await page.locator('.t-dialog:visible').getByRole('button',{name:'确认',exact:true}).click()
 const row=page.locator('tr').filter({hasText:'新设学院'})
 await row.getByRole('button',{name:'编辑',exact:true}).click()
 await page.getByPlaceholder('填写学院名称').fill('新设学院更新')
 await page.locator('.t-dialog:visible').getByRole('button',{name:'确认',exact:true}).click()
 await expect(page.locator('tr').filter({hasText:'新设学院更新'})).toBeVisible()
 await page.locator('.sidebar').getByText('场次配置',{exact:true}).click()
 await page.getByRole('button',{name:'新建场次',exact:true}).click()
 const drawer=page.locator('.t-drawer').filter({has:page.getByPlaceholder('如：秋季体测 · 第二批')})
 await drawer.getByPlaceholder('如：秋季体测 · 第二批').fill('限定学院年级场次')
 await drawer.getByPlaceholder('全部学院（可多选指定学院）').click()
 await page.locator('.t-select-option').getByText('新设学院更新',{exact:true}).click()
 await drawer.getByPlaceholder('如：秋季体测 · 第二批').click()
 await drawer.getByPlaceholder('全部年级（可多选指定年级）').click()
 await page.locator('.t-select-option').getByText('大一',{exact:true}).click()
 await drawer.getByPlaceholder('如：秋季体测 · 第二批').click()
 await drawer.locator('.t-form__item').filter({hasText:'测试地点'}).locator('input').fill('北操场')
 await drawer.getByRole('button',{name:'保存场次',exact:true}).click()
 await expect(drawer).not.toHaveClass(/t-drawer--open/)
 const session=page.locator('tr').filter({hasText:'限定学院年级场次'})
 await expect(session).toContainText('新设学院更新')
 await expect(session).toContainText('大一')
 await session.getByRole('button',{name:'编辑',exact:true}).click()
 await expect(drawer).toHaveClass(/t-drawer--open/)
 await expect(drawer).toContainText('新设学院更新')
 await expect(drawer).toContainText('大一')
 await page.screenshot({path:'test-results/session-college-scope.png',fullPage:true})
})

test('学校分配学院导出权限，学院菜单、深链接和导出范围遵守授权',async({page,request})=>{
  test.setTimeout(60000)
  const errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{if(message.type()==='warning'&&message.text().includes('[Vue warn]'))errors.push(message.text())})
  const base=`http://127.0.0.1:${process.env.TEST_SQL_PORT||'5190'}`
  const token=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fitness-cloudbase-session-v1')!).accessToken as string)
  const response=await request.post(base+'/auth',{data:{action:'provisionAccount',accessToken:token,args:[{username:'college-browser',password:'Browser-test-password-123!',role:'college_administrator',college:'人工智能与机器人学院',permissions:['students.view','reports.view']}]}})
  expect((await response.json()).success).toBe(true)
  await page.locator('.sidebar').getByText('账号管理',{exact:true}).click()
  const row=page.locator('tr').filter({hasText:'college-browser'})
  await row.getByRole('button',{name:'分配权限',exact:true}).click()
  const dialog=page.locator('.t-dialog:visible')
  await dialog.getByText('导出本院体测成绩',{exact:true}).click()
  await dialog.getByRole('button',{name:'确认',exact:true}).click()
  await expect(dialog).toBeHidden()
  await expect(row).toContainText('3 项权限')
  // 跨身份缓存的学校页签和直达 hash 不能打开学校页面。
  await page.getByRole('button',{name:'退出登录',exact:true}).click()
  await page.getByPlaceholder('请输入管理员账号').fill('college-browser')
  await page.getByPlaceholder('请输入密码').fill('Browser-test-password-123!')
  await page.getByRole('button',{name:'登录',exact:true}).click()
  await expect(page.getByRole('heading',{name:'本院工作概览',exact:true})).toBeVisible()
  const sidebar=page.locator('.sidebar')
  for(const name of ['账号管理','场次配置','预约查询','成绩导入','成绩管理'])await expect(sidebar.getByText(name,{exact:true})).toHaveCount(0)
  await page.goto('/#accounts')
  await expect(page.getByRole('heading',{name:'本院工作概览',exact:true})).toBeVisible()
  await expect(page).toHaveURL(/#overview$/)
  await sidebar.getByText('学生名单',{exact:true}).click()
  await expect(page.getByRole('button',{name:'导入学生名单',exact:true})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'导出当前名单',exact:true})).toHaveCount(0)
  await sidebar.getByText('本院体测成绩',{exact:true}).click()
  const download=page.waitForEvent('download')
  await page.getByRole('button',{name:'导出筛选结果',exact:true}).click()
  const saved=await download,csv=await readFile((await saved.path())!,'utf8')
  const rows=parseCsv(csv)
  expect(rows.length).toBeGreaterThan(1)
  expect(rows.slice(1).every(record=>record[2]==='人工智能与机器人学院')).toBe(true)
  await page.getByRole('button',{name:'查看单项',exact:true}).first().click()
  await expect(page.locator('.t-drawer:visible').getByText('单项成绩核对',{exact:true})).toBeVisible()
  expect(errors).toEqual([])
})

test('登录密码可显示隐藏，输错三次后服务端拒绝当天再次登录', async ({ page }) => {
  await page.goto('/#login')
  await page.getByPlaceholder('请输入管理员账号').fill('admin-test')
  const password = page.getByPlaceholder('请输入密码')
  await password.fill('incorrect-password')
  await expect(password).toHaveAttribute('type', 'password')
  await page.locator('.login-card .t-icon-browse-off').click()
  await expect(password).toHaveAttribute('type', 'text')
  await page.locator('.login-card .t-icon-browse').click()
  await expect(password).toHaveAttribute('type', 'password')
  const submit = page.getByRole('button', { name: '登录', exact: true })
  for (let i = 0; i < 3; i++) {
    await password.fill('incorrect-password')
    await submit.click()
    await expect(password).toHaveValue('')
    await expect(submit).toBeEnabled()
  }
  await password.fill('private-test-password')
  await submit.click()
  await expect(page.getByText('今日密码尝试次数已用完，请于北京时间明日零点后重试', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '管理平台登录', exact: true })).toBeVisible()
})

test('场次标题操作按钮保持成组靠右，窄窗口不溢出', async ({ page }) => {
  await page.goto('/#sessions')
  for (const width of [1800, 900, 640]) {
    await page.setViewportSize({ width, height: 1000 })
    const heading = page.locator('.sessions-heading')
    const round = heading.getByRole('button', { name: '新建轮次', exact: true })
    const session = heading.getByRole('button', { name: '新建场次', exact: true })
    await expect(round).toBeVisible()
    await expect(session).toBeVisible()
    const boxes = await Promise.all([heading.boundingBox(), round.boundingBox(), session.boundingBox()])
    const [container, left, right] = boxes
    expect(container && left && right).toBeTruthy()
    if (!container || !left || !right) throw new Error('缺少按钮布局信息')
    expect(Math.abs(left.y - right.y)).toBeLessThan(2)
    expect(right.x - left.x - left.width).toBeCloseTo(12, 0)
    expect(left.x).toBeGreaterThanOrEqual(container.x)
    expect(right.x + right.width).toBeLessThanOrEqual(container.x + container.width + 1)
    expect(Math.abs(right.x + right.width - container.x - container.width)).toBeLessThan(2)
  }
  await page.getByRole('button', { name: '新建轮次', exact: true }).click()
  await expect(page.locator('.t-dialog').filter({ hasText: '新建测试轮次' })).toBeVisible()
})

test('刷新只旋转原图标且等待实际请求结束，不插入额外加载圆圈',async({page})=>{
 await page.goto('/#bookings')
 const button=page.getByRole('button',{name:'刷新',exact:true});await expect(button).toBeEnabled()
 let release!:()=>void,intercepted=0;const pending=new Promise<void>(r=>release=r)
 await page.route('**/admin',async route=>{const body=route.request().postDataJSON();if(body?.action==='getBookingPage'){intercepted++;await pending}await route.continue()})
 try{
  await button.click();await expect(button).toBeDisabled();await expect(button.locator('.refresh-icon.is-refreshing')).toHaveCount(1);await expect(button.locator('.t-loading')).toHaveCount(0)
  await expect(page.getByRole('button',{name:'刷新当前页',exact:true}).locator('.refresh-icon.is-refreshing')).toHaveCount(1)
  expect(intercepted).toBe(1)
 }finally{release()}
 await expect(button).toBeEnabled();await expect(button.locator('.is-refreshing')).toHaveCount(0)
 await expect(page.getByRole('button',{name:'刷新当前页',exact:true}).locator('.is-refreshing')).toHaveCount(0)
})

test('成绩导出按项目ID匹配固定列，男女力量和耐力列正确',async({page})=>{
 await page.goto('/#results')
 const download=page.waitForEvent('download')
 await page.getByRole('row').filter({hasText:'秋季体测 · 第一批'}).getByRole('button',{name:'导出',exact:true}).click()
 const file=await (await download).path();expect(file).toBeTruthy()
 const rows=parseCsv(await readFile(file!,'utf8')),male=rows.find(r=>r[0]==='2026001001'),female=rows.find(r=>r[0]==='2026001002')
 expect(male?.slice(6,14)).toEqual(['172','62','3800','7.8','18','230','12','245'])
 expect(female?.slice(6,14)).toEqual(['162','52','3000','8.8','18','185','40','235'])
 expect(male?.length).toBe(rows[0].length);expect(female?.length).toBe(rows[0].length)
})

test('预约查询按服务端分页并随筛选重查，不调用全量预约接口',async({page})=>{
 const requests:{action:string;args:Record<string,unknown>[]}[]=[]
 page.on('request',r=>{if(r.method()==='POST'){try{const body=r.postDataJSON();if(['getBookingPage','getBookings','getSessions','getSessionPage'].includes(body.action))requests.push(body)}catch{}}})
 await page.goto('/#bookings')
 await expect.poll(()=>requests.filter(r=>r.action==='getBookingPage').length).toBeGreaterThan(0)
 expect(requests.some(r=>r.action==='getBookings')).toBeFalsy()
 expect(requests.some(r=>r.action==='getSessions'||r.action==='getSessionPage')).toBeFalsy()
 expect(requests.at(-1)?.args[0]).toMatchObject({page:1,pageSize:20})
 await page.locator('.t-pagination__number').filter({hasText:/^2$/}).click()
 await expect.poll(()=>requests.at(-1)?.args[0].page).toBe(2)
 const allDownload=page.waitForEvent('download');await page.getByRole('button',{name:'导出当前名单'}).click()
 const allFile=await(await allDownload).path(),allRows=parseCsv(await readFile(allFile!,'utf8'))
 expect(allRows).toHaveLength(151)
 expect(new Set(allRows.slice(1).map(row=>row[0])).size).toBe(150)
 expect(allRows.slice(1).every(row=>row[4]&&row[5]&&!row[5].includes('undefined'))).toBeTruthy()
 expect(requests.filter(r=>r.args[0].pageSize===100).map(r=>r.args[0].page)).toEqual([1,2])
 await page.getByPlaceholder('搜索姓名、学号或预约码').fill('2026001002')
 await expect.poll(()=>requests.at(-1)?.args[0]).toMatchObject({page:1,search:'2026001002'})
 await expect(page.getByRole('row').filter({hasText:'陈同学'})).toHaveCount(0)
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'导出当前名单'}).click()
 const file=await(await download).path(),rows=parseCsv(await readFile(file!,'utf8'))
 expect(rows).toHaveLength(2);expect(rows[1][0]).toBe('2026001002')
 await page.getByRole('button',{name:'全部场次',exact:true}).click()
 await expect.poll(()=>requests.find(r=>r.action==='getSessionPage')?.args[0]).toMatchObject({page:1,pageSize:20})
 await page.locator('.t-dialog').getByRole('button',{name:'全部场次',exact:true}).click()
})
test('账号管理支持预录教师并按版本停用',async({page})=>{
 await page.locator('.sidebar').getByText('账号管理',{exact:true}).click()
 await page.getByRole('button',{name:'预录账号',exact:true}).click()
  await page.getByPlaceholder('填写学校账号').fill('new-staff')
 await page.getByPlaceholder('10至32位，至少包含三类字符').fill('New-password-123!')
 await page.getByPlaceholder('请选择',{exact:true}).last().click()
 await page.getByText('现场签到人员',{exact:true}).click()
 await page.getByRole('button',{name:'确认',exact:true}).click()
 const row=page.getByRole('row').filter({hasText:'new-staff'})
 await expect(row).toBeVisible()
 await row.getByRole('button',{name:'停用',exact:true}).click()
 await page.getByRole('button',{name:'确认',exact:true}).click()
 await expect(row.getByRole('button',{name:'启用',exact:true})).toBeVisible()
 let linkInput:Record<string,unknown>|undefined
 page.on('request',r=>{if(r.method()==='POST'){try{const b=r.postDataJSON();if(b.action==='linkAccount')linkInput=b.args[0]}catch{}}})
 await row.getByRole('button',{name:'关联 UID',exact:true}).click()
 await page.getByRole('button',{name:'确认',exact:true}).click()
 await expect.poll(()=>linkInput?.version).toBe(3)
 await expect(row.getByRole('button',{name:'启用',exact:true})).toBeVisible()
})
test('创建第二轮次后新场次可明确选择所属轮次',async({page})=>{
 await page.locator('.sidebar').getByText('场次配置',{exact:true}).click()
 await page.getByRole('button',{name:'新建轮次',exact:true}).click()
  await page.getByPlaceholder('填写轮次名称').fill('第二轮体测')
 await page.getByPlaceholder('2026—2027',{exact:true}).fill('2026—2027')
 await page.getByRole('button',{name:'确认',exact:true}).click()
 await expect(page.getByPlaceholder('填写轮次名称')).not.toBeVisible()
 await page.getByRole('button',{name:'新建场次',exact:true}).click()
 await page.getByPlaceholder('请选择测试轮次').click()
 await expect(page.getByText('第二轮体测 · 2026—2027',{exact:true})).toBeVisible()
})
test('未发布成绩可修订并查看审计记录',async({page})=>{
 await page.locator('.sidebar').getByText('成绩管理',{exact:true}).click()
 const row=page.getByRole('row').filter({hasText:'未发布'}).first()
 await row.getByRole('button',{name:'查看明细',exact:true}).click()
 await page.locator('.t-drawer:visible').getByRole('button',{name:'单项成绩',exact:true}).first().click()
 await page.getByRole('button',{name:'修订或核分',exact:true}).click()
  await page.getByPlaceholder('填写核实依据和修订原因').fill('浏览器回归核实原始值')
 await page.getByRole('button',{name:'确认',exact:true}).click()
 await expect(page.getByPlaceholder('填写核实依据和修订原因')).not.toBeVisible()
 await page.getByRole('button',{name:'查看修订记录',exact:true}).click()
 await expect(page.getByText('浏览器回归核实原始值',{exact:false})).toBeVisible()
})
test('多页签保留导入，刷新页签确认后清空', async ({ page }) => {
  await openImport(page)
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: '待导入.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(scoreCsv),
    })
  await expect(page.getByText('通过 1 条', { exact: true })).toBeVisible()
  await page.locator('.sidebar').getByText('成绩管理', { exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '成绩管理', exact: true }),
  ).toBeVisible()
  await page.locator('.sidebar').getByText('成绩导入', { exact: true }).click()
  await expect(page.getByText('通过 1 条', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '刷新当前页', exact: true }).click()
  await expect(
    page.getByText('丢弃未提交内容？', { exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(page.getByText('通过 1 条', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '刷新当前页', exact: true }).click()
  await page.getByRole('button', { name: '离开并丢弃', exact: true }).click()
  await expect(page.getByText('通过 1 条', { exact: true })).not.toBeVisible()
})
test('隐藏的导入草稿在退出和浏览器刷新时仍受保护', async ({ page }) => {
  await openImport(page)
  await page.locator('.t-form input').first().fill('尚未保存的批次')
  await page.locator('.sidebar').getByText('工作概览', { exact: true }).click()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(
    page.getByText('丢弃未提交内容？', { exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: '继续编辑', exact: true }).click()
  const dialog = page.waitForEvent('dialog').then(async (value) => {
    expect(value.type()).toBe('beforeunload')
    await value.dismiss()
  })
  await Promise.all([
    dialog,
    page.evaluate(() => window.location.reload()).catch(() => {}),
  ])
  await page.locator('.sidebar').getByText('成绩导入', { exact: true }).click()
  await expect(page.locator('.t-form input').first()).toHaveValue(
    '尚未保存的批次',
  )
  await page.getByRole('button', { name: '退出登录' }).click()
  await page.getByRole('button', { name: '离开并丢弃', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '管理平台登录' }),
  ).toBeVisible()
})
test('外观设置持久化，系统主题实时更新', async ({ page }) => {
  await page.getByRole('button', { name: '切换主题', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('theme-mode', 'dark')
  await page.getByRole('button', { name: '折叠侧栏', exact: true }).click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('theme-mode', 'dark')
  await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/)
  await page.getByRole('button', { name: '界面设置', exact: true }).click()
  await page.getByText('跟随系统', { exact: true }).click()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('theme-mode', 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('theme-mode', 'dark')
  await page.getByText('运动绿', { exact: true }).click()
  await page.screenshot({
    path: 'test-results/workspace-settings-dark.png',
    fullPage: true,
  })
})
test('页签去重、关闭其他页面及全部页面', async ({ page }) => {
  for (const title of ['学生名单', '预约查询', '学生名单'])
    await page.locator('.sidebar').getByText(title, { exact: true }).click()
  await expect(page.locator('.workspace-tabs .t-tabs__nav-item')).toHaveCount(3)
  await page.getByRole('button', { name: '页签操作', exact: true }).click()
  await page.getByText('关闭其他页', { exact: true }).click()
  await expect(page.locator('.workspace-tabs .t-tabs__nav-item')).toHaveCount(2)
  await page.getByRole('button', { name: '页签操作', exact: true }).click()
  await page.getByText('关闭全部页', { exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '工作概览', exact: true }),
  ).toBeVisible()
  await expect(page.locator('.workspace-tabs .t-tabs__nav-item')).toHaveCount(1)
  await page.screenshot({
    path: 'test-results/workspace-light.png',
    fullPage: true,
  })
})

test('预约查询不再声称统计入场人数', async ({ page }) => {
  await page.goto('/#bookings')
  await expect(
    page.getByText('预约、签到与入场人数分别统计', { exact: true }),
  ).toHaveCount(0)
  await expect(
    page.getByText('签到仅表示已到场，不代表仍在场或已完成体测', {
      exact: true,
    }),
  ).toBeVisible()
})
test('预约签到筛选只有三个唯一选项且结果一致', async ({ page }) => {
  await page.goto('/#bookings')
  // 服务端分页不保证指定学生在第一页；先限定到已知的少量名单再检查状态。
  await page.getByPlaceholder('搜索姓名、学号或预约码').fill('202600100')
  const select = page.locator('.toolbar .t-select__wrap').last()
  await select.click()
  expect(await page.locator('.t-select-option').allTextContents()).toEqual([
    '全部',
    '待签到',
    '已签到',
  ])
  await page
    .locator('.t-select-option')
    .filter({ hasText: /^已签到$/ })
    .click()
  await expect(
    page.getByRole('row').filter({ hasText: '李同学' }),
  ).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: '陈同学' })).toHaveCount(
    0,
  )
  await select.click()
  await page
    .locator('.t-select-option')
    .filter({ hasText: /^待签到$/ })
    .click()
  // 赵同学预约的是次日场次，待签到断言不受当天场次的超时规则影响。
  await expect(
    page.getByRole('row').filter({ hasText: '赵同学' }),
  ).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: '李同学' })).toHaveCount(
    0,
  )
})
test('登录入口、刷新保持和退出返回', async ({ page }) => {
  await page.goto('/#sessions')
  await expect(
    page.getByRole('heading', { name: '管理平台登录' }),
  ).toBeVisible()
  await page.screenshot({ path: 'test-results/login.png', fullPage: true })
  await page.getByPlaceholder('请输入管理员账号').fill('admin-test')
  await page.getByPlaceholder('请输入密码').fill('private-test-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '场次配置', exact: true }),
  ).toBeVisible()
  const stored = await page.evaluate(() =>
    JSON.stringify({ ...sessionStorage, ...localStorage }),
  )
  expect(stored).not.toContain('private-test-password')
  expect(stored).not.toContain('admin-test')
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '场次配置', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(
    page.getByRole('heading', { name: '管理平台登录' }),
  ).toBeVisible()
  await page.goto('/#results')
  await expect(
    page.getByRole('heading', { name: '管理平台登录' }),
  ).toBeVisible()
})
test('填表规范默认折叠并可展开收起', async ({ page }) => {
  await openImport(page)
  const rule = page.getByText('使用模板表头，学号按文本填写，保留前导零。', {
    exact: true,
  })
  await expect(rule).not.toBeVisible()
  await page.getByText('填表规范', { exact: true }).click()
  await expect(rule).toBeVisible()
  await page.getByText('填表规范', { exact: true }).click()
  await expect(rule).not.toBeVisible()
})
test('切换筛选清除隐藏的学生选择', async ({ page }) => {
  await page.goto('/#students')
  await page
    .getByRole('row')
    .filter({ hasText: '2026001001' })
    .locator('.t-checkbox')
    .click()
  await expect(
    page.getByRole('button', { name: '批量修改学院 / 班级' }),
  ).toBeEnabled()
  await page.getByPlaceholder('搜索学号、姓名或班级').fill('李同学')
  await expect(
    page.getByRole('button', { name: '批量修改学院 / 班级' }),
  ).toBeDisabled()
})
test('新文件读取失败不保留旧成绩文件', async ({ page }) => {
  await openImport(page)
  await page.locator('input[type=file]').setInputFiles({
    name: '正确.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(scoreCsv),
  })
  await expect(page.getByText('通过 1 条', { exact: true })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles({
    name: '错误.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('invalid'),
  })
  await expect(
    page.getByText('请选择 .xlsx 或 UTF-8 编码的 .csv 文件', { exact: true }),
  ).toBeVisible()
  await expect(page.getByText('正确.csv', { exact: true })).not.toBeVisible()
  await expect(
    page.getByRole('button', { name: '重新校验当前文件' }),
  ).not.toBeVisible()
})
test('六个管理页面均可访问，工作概览正常渲染', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  for (const [hash, title] of [
    ['overview', '工作概览'],
    ['sessions', '场次配置'],
    ['bookings', '预约查询'],
    ['students', '学生名单'],
    ['results', '成绩管理'],
    ['import', '成绩导入'],
  ]) {
    await page.goto('/#' + hash)
    await expect(
      page.getByRole('heading', { name: title, exact: true }),
    ).toBeVisible()
    await expect(page.locator('.t-loading--full')).toHaveCount(0)
  }
  await page.goto('/#overview')
  await expect(page.locator('.stat-number').first()).toHaveText('60')
  await page.screenshot({ path: 'test-results/overview.png', fullPage: true })
  expect(errors).toEqual([])
})
test('场次暂停与重新开放保留预约人数', async ({ page }) => {
  await page.goto('/#sessions')
  const row = page.getByRole('row').filter({ hasText: '秋季体测 · 现场测试' })
  await expect(row).toContainText('60 / 80')
  await row.getByRole('button', { name: '暂停', exact: true }).click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(row).toContainText('已暂停')
  await expect(row).toContainText('60 / 80')
  await row.getByRole('button', { name: '开放', exact: true }).click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(row).toContainText('开放中')
})
test('错误成绩阻止导入，修正后导入、明细核对与发布', async ({ page }) => {
  await openImport(page)
  await page.locator('.t-form input').first().fill('成绩导入回归批次')
  await page.locator('input[type=file]').setInputFiles({
    name: '错误成绩.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(scoreCsv.replace('172,62', '172,')),
  })
  await expect(page.getByText('错误 1 条', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /确认导入/ })).toBeDisabled()
  await page.locator('input[type=file]').setInputFiles({
    name: '成绩.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(scoreCsv),
  })
  await expect(page.getByText('通过 1 条', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '单项成绩', exact: true }).click()
  await expect(page.getByText('男生 · 大一', { exact: true })).toBeVisible()
  await page.locator('.t-drawer__close-btn:visible').last().click()
  await page.getByRole('button', { name: '确认导入 1 条成绩' }).click()
  await expect(page.getByText(/已导入，尚未发布/)).toBeVisible()
  await page.getByRole('button', { name: '前往成绩管理' }).click()
  const row = page.getByRole('row').filter({ hasText: '成绩导入回归批次' })
  await expect(row).toContainText('未发布')
  await row.getByRole('button', { name: '发布成绩', exact: true }).click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(row).toContainText('已发布')
  await row.getByRole('button', { name: '撤回发布', exact: true }).click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(row).toContainText('未发布')
})
test('学生名单导入保留前导零，重复学号整批拒绝', async ({ page }) => {
  await page.goto('/#students')
  const csv =
    '学号,姓名,性别,年级,学院,班级\n00001234,新同学,女,1,体育学院,体教2601'
  await page.locator('input[type=file]').setInputFiles({
    name: '学生名单.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
  await expect(page.getByText('00001234', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await page.getByPlaceholder('搜索学号、姓名或班级').fill('00001234')
  await expect(
    page.getByRole('row').filter({ hasText: '00001234' }),
  ).toContainText('新同学')
  await page.locator('input[type=file]').setInputFiles({
    name: '重复名单.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await expect(page.getByText(/学号重复或已在学生名单中/)).toBeVisible()
})
test('预约筛选与CSV下载', async ({ page }) => {
  await page.goto('/#bookings')
  await page.getByPlaceholder('搜索姓名、学号或预约码').fill('2026001002')
  await expect(
    page.getByRole('row').filter({ hasText: '李同学' }),
  ).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: '陈同学' })).toHaveCount(
    0,
  )
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出当前名单' }).click()
  expect((await download).suggestedFilename()).toBe('预约名单.csv')
})
test('Excel工作表能读取并进行同一套成绩校验', async ({ page }) => {
  await openImport(page)
  await page
    .locator('input[type=file]')
    .setInputFiles('browser-tests/fixtures/results.xlsx')
  await expect(page.getByText('通过 1 条', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('row').filter({ hasText: '2026001001' }),
  ).toContainText('陈同学')
  await page.screenshot({ path: 'test-results/import.png', fullPage: true })
})
test('新建场次校验必填项并保存', async ({ page }) => {
  await page.goto('/#sessions')
  await page.getByRole('button', { name: '新建场次', exact: true }).click()
  await page.getByRole('button', { name: '保存场次', exact: true }).click()
  await expect(page.getByText(/请填写场次名称和测试地点/)).toBeVisible()
  await page.getByPlaceholder('如：秋季体测 · 第二批').fill('周末专项体测')
  await page.locator('.t-drawer .t-form__item').filter({ hasText: '测试地点' }).locator('input').fill('回归测试地点')
  await page.getByRole('button', { name: '保存场次', exact: true }).click()
  await expect(
    page.getByRole('row').filter({ hasText: '周末专项体测' }),
  ).toContainText('开放中')
})
test('选择学生后批量修改学院班级', async ({ page }) => {
  await page.goto('/#students')
  const row = page.getByRole('row').filter({ hasText: '2026001001' })
  await row.locator('.t-checkbox').click()
  await expect(row.getByRole('checkbox')).toBeChecked()
  await page.getByRole('button', { name: '批量修改学院 / 班级' }).click()
  const dialog = page.locator('.t-dialog:visible')
  await dialog.getByPlaceholder('请选择学院').click()
  await page.locator('.t-select-option:visible').getByText('体育学院',{exact:true}).click()
  await dialog.locator('.t-form__item').filter({hasText:'班级'}).locator('input').fill('体教2601')
  await dialog.getByRole('button', { name: '确认', exact: true }).click()
  await expect(row).toContainText('体育学院')
  await expect(row).toContainText('体教2601')
})

test('页签保留筛选，单页关闭后重新打开清空筛选', async ({ page }) => {
  await page.locator('.sidebar').getByText('学生名单', { exact: true }).click()
  const search = page.locator('.toolbar input').first()
  await search.fill('陈同学')
  await page.locator('.sidebar').getByText('预约查询', { exact: true }).click()
  await page.locator('.sidebar').getByText('学生名单', { exact: true }).click()
  await expect(search).toHaveValue('陈同学')
  await expect(page.getByRole('row').filter({ hasText: '李同学' })).toHaveCount(
    0,
  )
  await page
    .locator('.workspace-tabs .t-tabs__nav-item')
    .filter({ hasText: '学生名单' })
    .locator('.remove-btn')
    .click()
  await page.locator('.sidebar').getByText('学生名单', { exact: true }).click()
  await expect(search).toHaveValue('')
  await expect(
    page.getByRole('row').filter({ hasText: '李同学' }),
  ).toBeVisible()
})

test('平台令牌即将到期时刷新一次，刷新页面保持业务登录', async ({ page }) => {
  let refreshes = 0
  page.on('request', request => {
    if (request.method() === 'POST' && request.postDataJSON()?.action === 'refresh') refreshes++
  })
  const original = await page.evaluate(() => {
    const key = 'fitness-cloudbase-session-v1'
    const value = JSON.parse(sessionStorage.getItem(key) || 'null')
    const access = value.accessToken
    value.expiresAt = 1
    sessionStorage.setItem(key, JSON.stringify(value))
    return access
  })
  await page.reload()
  await expect(page.getByRole('heading', { name: '工作概览', exact: true })).toBeVisible()
  const next = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fitness-cloudbase-session-v1') || 'null'))
  expect(next.accessToken).not.toBe(original)
  expect(next.expiresAt).toBeGreaterThan(Date.now())
  expect(refreshes).toBe(1)
})
