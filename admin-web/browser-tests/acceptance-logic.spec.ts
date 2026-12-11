import {test,expect} from '@playwright/test'
const base=`http://127.0.0.1:${process.env.TEST_SQL_PORT||'5190'}`
test('验收修复：学校真实统计、免测窗口配置、学院预警跟进完整交互',async({page,request})=>{
 test.setTimeout(90000);page.setDefaultTimeout(15000)
 await request.post(base+'/__reset')
 async function api(token:string,group:string,action:string,args:unknown[]=[]){const result=await(await request.post(base+'/'+group,{data:{action,args,...(token?{accessToken:token}:{})}})).json();expect(result.success,JSON.stringify(result)).toBe(true);return result.data}
 const school=(await api('','auth','login',['admin-test','private-test-password'])).accessToken
 const system=(await api('','auth','login',['system-test','System-test-123!'])).accessToken
 const row=(await api(school,'admin','getStudentScorePage',[{page:1,pageSize:1,published:'true'}])).items[0]
 await api(system,'auth','provisionAccount',[{username:'accept-college',password:'College-test-123!',role:'college_administrator',college:row.student.college,permissions:['reports.view','reports.export']}])
 let batch=await api(school,'admin','getResultBatch',[row.batchId])
 await api(school,'admin','setPublished',[batch.id,false,batch.version]);batch=await api(school,'admin','getResultBatch',[row.batchId])
 batch=await api(school,'admin','reviseReport',[{reportId:row.report.id,batchVersion:batch.version,responseScope:'report',reason:'验收边界测试低分来源',items:row.report.items.filter((i:{id:string})=>!['height','weight'].includes(i.id)).map((i:{id:string;value:number;status:string})=>({id:i.id,value:i.value,status:i.status,review:{score:40,bonus:0}}))}])
 await api(school,'admin','setPublished',[batch.id,true,batch.version])
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 async function login(username:string,password:string){await page.goto('/#login');await page.getByPlaceholder('请输入管理员账号').fill(username);await page.getByPlaceholder('请输入密码').fill(password);await page.getByRole('button',{name:'登录',exact:true}).click()}
 await login('admin-test','private-test-password');await page.goto('/#statistics')
 await expect(page.getByText('总体报表',{exact:true})).toBeVisible();await expect(page.locator('.statistics-charts canvas')).toHaveCount(4)
 await page.getByText('单项分析',{exact:true}).click();await expect(page.locator('.statistics-charts canvas')).toHaveCount(6)
 await page.getByText('历年对比',{exact:true}).click();await expect(page.locator('.t-table__body:visible')).toContainText('2026—2027')
 await page.goto('/#sessions');await page.getByRole('button',{name:'免测申请与审核时限',exact:true}).click()
 const dialog=page.locator('.t-dialog:visible')
 await dialog.locator('.t-select').click();await page.getByText('浏览器回归轮次 · 2026—2027',{exact:true}).click()
 await expect(dialog.locator('.t-date-picker')).toHaveCount(3)
 await dialog.getByRole('button',{name:'确认',exact:true}).click();await expect(dialog).toHaveCount(0)
 expect((await api(school,'admin','getRounds')).find((r:{name:string})=>r.name==='浏览器回归轮次').windowVersion).toBe(2)
 await page.getByRole('button',{name:'退出登录',exact:true}).click();await login('accept-college','College-test-123!');await page.goto('/#health-alerts')
 await expect(page.locator('.t-table__body:visible')).toContainText('低分预警');await page.getByRole('button',{name:'查看',exact:true}).first().click()
 const follow=page.locator('.t-dialog:visible');await follow.locator('textarea').fill('已联系学生，已安排针对性锻炼指导。');await follow.getByText('已完成',{exact:true}).click();await follow.getByRole('button',{name:'保存跟进',exact:true}).click()
 await expect(follow.locator('tbody')).toContainText('已联系学生');await expect(follow.locator('tbody')).toContainText('accept-college');await expect(follow.locator('tbody')).toContainText('已完成')
 expect(errors).toEqual([])
})
