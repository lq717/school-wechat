import {test,expect} from '@playwright/test'
import ExcelJS from 'exceljs'
const base=`http://127.0.0.1:${process.env.TEST_SQL_PORT||'5190'}`

test('学校来信红点、学院阅读回执、本院提醒及筛选XLSX导出连通',async({page,request})=>{
 test.setTimeout(90000)
 page.setDefaultTimeout(15000)
 await request.post(base+'/__reset')
 async function api(token:string,group:string,action:string,args:unknown[]=[]){const result=await(await request.post(base+'/'+group,{data:{action,args,...(token?{accessToken:token}:{})}})).json();expect(result.success,JSON.stringify(result)).toBe(true);return result.data}
 const school=(await api('','auth','login',['admin-test','private-test-password'])).accessToken
 const system=(await api('','auth','login',['system-test','System-test-123!'])).accessToken
 const student=(await api(school,'admin','getStudentScorePage',[{page:1,pageSize:1,published:'true'}])).items[0].student
 await api(school,'admin','updateStudents',[[student.id],{college:student.college,className:student.className,major:'测试专业'}])
 const colleges=await api(school,'admin','getColleges')
 const college=colleges.find((row:{name:string})=>row.name===student.college)||await api(school,'admin','saveCollege',[{name:student.college}])
 await api(system,'auth','provisionAccount',[{username:'message-college',password:'College-test-123!',role:'college_administrator',college:student.college,permissions:['reports.view','reports.export']}])
 await api(system,'auth','provisionAccount',[{username:'message-student',password:'Student-test-123!',studentId:student.id}])
 const studentToken=(await api('','auth','login',['message-student','Student-test-123!'])).accessToken
 const notice=await api(school,'auth','saveNotification',[{title:'学校发给本院的体测安排',body:'请学院老师及时安排学生体测。',category:'arrangement',audience:'college_admin',collegeIds:[college.id]}])
 await api(school,'auth','publishNotification',[notice])
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('/#login');await page.getByPlaceholder('请输入管理员账号').fill('message-college');await page.getByPlaceholder('请输入密码').fill('College-test-123!');await page.getByRole('button',{name:'登录',exact:true}).click()
 await expect(page.getByRole('heading',{name:'本院工作概览',exact:true})).toBeVisible()
 await expect(page.locator('.sidebar .t-badge--dot:visible')).toHaveCount(1)
 await page.locator('.sidebar').getByText('通知与反馈',{exact:true}).click();await expect(page.locator('.sidebar .t-badge--dot:visible')).toHaveCount(2);await page.locator('.sidebar').getByText('消息中心',{exact:true}).click()
 await expect(page.getByText('未读',{exact:true})).toBeVisible()
 await page.getByText(notice.title,{exact:true}).click()
 await expect(page.locator('.t-dialog:visible')).toContainText(notice.body)
 await expect(page.locator('.sidebar .t-badge--dot')).toHaveCount(0)
 const receipts=await api(school,'auth','getNotificationReceipts',[{id:notice.id,page:1,pageSize:20}]);expect(receipts.items[0].read_at).toBeTruthy()
 await page.locator('.t-dialog:visible .t-dialog__close').click()
 await page.getByText('已发送锻炼提醒',{exact:true}).click();await page.getByRole('button',{name:'新建锻炼提醒',exact:true}).click()
 const dialog=page.locator('.t-dialog:visible')
 await dialog.locator('input').first().fill('本院锻炼提醒')
 await dialog.locator('.t-select').click();await page.getByText('本院全部学生',{exact:true}).click()
 await dialog.locator('textarea').fill('请本院同学按老师指导进行锻炼，注意安全。')
 await dialog.getByRole('button',{name:'保存草稿',exact:true}).click()
 await page.getByRole('button',{name:'发布',exact:true}).click()
 await expect(page.locator('.t-dialog:visible')).toContainText('当前匹配 1 个有效接收账号')
 await page.locator('.t-dialog:visible').getByRole('button',{name:'确认',exact:true}).click()
 await expect(page.getByText('已发布',{exact:true})).toBeVisible()
 const inbox=await api(studentToken,'auth','getMessagePage',[{page:1,pageSize:20}]);expect(inbox.unread).toBe(1);expect(inbox.items[0].title).toBe('本院锻炼提醒')
 await api(studentToken,'auth','getMessage',[inbox.items[0].id])
 await page.getByRole('button',{name:'送达与阅读',exact:true}).click();await expect(page.locator('.t-dialog:visible')).toContainText('message-student');await expect(page.locator('.t-dialog:visible tbody')).not.toContainText('未读');await page.locator('.t-dialog:visible .t-dialog__close').click()
 await page.locator('.sidebar').getByText('成绩与统计',{exact:true}).click();await page.locator('.sidebar').getByText('本院体测统计',{exact:true}).click()
 await expect(page.getByRole('heading',{name:'体测统计',exact:true})).toBeVisible()
 await expect(page.locator('.statistics-charts canvas')).toHaveCount(4)
 await page.getByText('完整体质数据与导出',{exact:true}).click()
 const input=page.locator('.score-filter-form .t-form__item').filter({hasText:'姓名 / 学号'}).locator('input')
 await input.fill(student.studentNo);await page.getByPlaceholder('名单登记的专业名称').fill('测试专业');await page.getByRole('button',{name:'选择班级',exact:true}).click();await page.getByPlaceholder('搜索班级').fill(student.className);await page.locator('.t-dialog:visible').getByRole('button',{name:'查询',exact:true}).click();await page.locator('.t-dialog:visible').getByRole('button',{name:'选择',exact:true}).first().click();await page.locator('.score-query-actions').getByRole('button',{name:'查询',exact:true}).click()
 await expect(page.locator('.t-table__body:visible')).toContainText(student.studentNo)
 const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'导出 XLSX',exact:true}).click();const download=await downloadPromise
 expect(download.suggestedFilename()).toMatch(/\.xlsx$/)
 const workbook=new ExcelJS.Workbook();await workbook.xlsx.readFile((await download.path())!)
 const sheet=workbook.worksheets[0];expect(sheet.getRow(1).values).toContain('肺活量测量值');expect(sheet.rowCount).toBeGreaterThan(1)
 for(let index=2;index<=sheet.rowCount;index++){expect(sheet.getRow(index).getCell(1).value).toBe(student.studentNo);expect(sheet.getRow(index).getCell(3).value).toBe(student.college);expect(sheet.getRow(index).getCell(4).value).toBe('测试专业');expect(sheet.getRow(index).getCell(5).value).toBe(student.className)}
 expect(errors).toEqual([])
})
