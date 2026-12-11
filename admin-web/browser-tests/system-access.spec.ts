import {test,expect,type Page} from '@playwright/test'
const base=`http://127.0.0.1:${process.env.TEST_SQL_PORT||'5190'}`
async function login(page:Page,username:string,password:string){
 await page.goto('/#login')
 await page.getByPlaceholder('请输入管理员账号').fill(username)
 await page.getByPlaceholder('请输入密码',{exact:true}).fill(password)
 await page.getByRole('button',{name:'登录',exact:true}).click()
}
test('系统账号独占账号模型日志，学校与学院导航和接口均隔离',async({page,request})=>{
 test.setTimeout(90000)
 await request.post(base+'/__reset')
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 async function api(token:string,group:string,action:string,args:unknown[]=[]){return(await request.post(base+'/'+group,{data:{accessToken:token||undefined,action,args}})).json()}
 const school=(await api('','auth','login',['admin-test','private-test-password'])).data.accessToken
 const system=(await api('','auth','login',['system-test','System-test-123!'])).data.accessToken
 const college=await api(school,'admin','saveCollege',[{name:'权限检查学院'}]);expect(college.success).toBe(true)
 expect((await api(system,'auth','provisionAccount',[{username:'scope-college',password:'College-test-123!',role:'college_administrator',college:'权限检查学院',permissions:['students.view','reports.view']}])).success).toBe(true)
 await login(page,'system-test','System-test-123!')
 await expect(page.getByRole('heading',{name:'系统管理',exact:true})).toBeVisible()
 await expect(page.locator('.sidebar').getByText('体测业务',{exact:true})).toHaveCount(0)
 await page.getByRole('button',{name:'模型配置',exact:true}).click()
 await expect(page.getByRole('heading',{name:'模型配置',exact:true})).toBeVisible()
 await expect(page.getByText('模型连接',{exact:true})).toBeVisible()
 await page.goto('/#accounts')
 await expect(page.getByRole('heading',{name:'账号管理',exact:true})).toBeVisible()
 await expect(page.locator('tbody')).toContainText('system-test')
 await page.goto('/#results');await expect(page).toHaveURL(/#overview$/)
 await page.getByRole('button',{name:'退出登录',exact:true}).click()
 await login(page,'admin-test','private-test-password')
 await expect(page.getByRole('heading',{name:'工作概览',exact:true})).toBeVisible()
 for(const title of ['账号管理','模型配置','访问日志'])await expect(page.locator('.sidebar').getByText(title,{exact:true})).toHaveCount(0)
 for(const id of ['accounts','ai-settings','access-logs']){await page.goto('/#'+id);await expect(page).toHaveURL(/#overview$/)}
 expect((await api(school,'admin','getAiSettings')).error.code).toBe('FORBIDDEN')
 expect((await api(school,'auth','getAccounts',[{page:1,pageSize:20}])).error.code).toBe('FORBIDDEN')
 await page.getByRole('button',{name:'退出登录',exact:true}).click()
 await login(page,'scope-college','College-test-123!')
 await expect(page.getByRole('heading',{name:'本院工作概览',exact:true})).toBeVisible()
 for(const title of ['账号管理','模型配置','访问日志'])await expect(page.locator('.sidebar').getByText(title,{exact:true})).toHaveCount(0)
 await page.goto('/#ai-settings');await expect(page).toHaveURL(/#overview$/)
 await page.getByRole('button',{name:'退出登录',exact:true}).click()
 await login(page,'system-test','System-test-123!');await page.goto('/#access-logs')
 await expect(page.getByRole('heading',{name:'访问日志',exact:true})).toBeVisible()
 await expect(page.locator('tbody')).toContainText('admin-test')
 await expect(page.locator('tbody')).toContainText('越权访问已拒绝')
 await page.getByPlaceholder('搜索账号或接口名称').fill('admin-test');await page.getByRole('button',{name:'查询',exact:true}).click()
 await expect(page.locator('tbody')).toContainText('admin-test')
 await expect(page.locator('tbody')).not.toContainText('system-test')
 expect(errors).toEqual([])
})
