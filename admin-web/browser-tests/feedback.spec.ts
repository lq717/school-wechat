import {test,expect} from '@playwright/test'
const base=`http://127.0.0.1:${process.env.TEST_SQL_PORT||'5190'}`
test('学生真实提交、后台筛选回复、消息收件和办结详情闭环',async({page,request})=>{
 await request.post(base+'/__reset')
 async function api(token:string,group:string,action:string,args:unknown[]=[]){const r=await request.post(base+'/'+group,{data:{action,args,...(token?{accessToken:token}:{})}});const result=await r.json();expect(result.success,JSON.stringify(result)).toBe(true);return result.data}
 const school=(await api('','auth','login',['admin-test','private-test-password'])).accessToken
 const system=(await api('','auth','login',['system-test','System-test-123!'])).accessToken
 const student=(await api(school,'admin','getStudentPage',[{page:1,pageSize:1}])).items[0]
 await api(system,'auth','provisionAccount',[{username:'feedback-student',password:'Feedback-student-123!',studentId:student.id}])
 const token=(await api('','auth','login',['feedback-student','Feedback-student-123!'])).accessToken
 const feedback=await api(token,'auth','submitFeedback',[{requestId:'browser-feedback-1',category:'booking',description:'预约场次显示异常，请老师帮助核实处理。',context:'本周体测预约'}])
 await page.goto('/#login');await page.getByPlaceholder('请输入管理员账号').fill('admin-test');await page.getByPlaceholder('请输入密码').fill('private-test-password');await page.getByRole('button',{name:'登录',exact:true}).click()
 await expect(page.getByRole('heading',{name:'工作概览',exact:true})).toBeVisible()
 await page.locator('.sidebar').getByText('通知与反馈',{exact:true}).click()
 await page.locator('.sidebar').getByText('学生反馈',{exact:true}).click()
 await expect(page.locator('tbody')).toContainText(student.name)
 await page.getByRole('button',{name:'查看处理',exact:true}).click()
 const dialog=page.locator('.t-dialog:visible')
 await expect(dialog).toContainText(student.studentNo)
 await dialog.getByRole('button',{name:'开始处理',exact:true}).click()
 await expect(dialog).toContainText('处理中')
 await dialog.locator('textarea').fill('已核实预约信息，请重新打开预约页面查看。')
 await dialog.getByRole('button',{name:'回复并办结',exact:true}).click()
 await expect(dialog).toContainText('已办结')
 await expect(dialog.locator('textarea')).toHaveCount(0)
 const detail=await api(token,'auth','getMyFeedbackDetail',[feedback.id]);expect(detail.reply).toContain('已核实预约信息')
 const messages=await api(token,'auth','getMessagePage',[{page:1,pageSize:20}]);expect(messages.unread).toBe(1);expect(messages.items[0].title).toBe('问题反馈处理结果')
 expect((await api(token,'auth','getFeedbackQuota')).remaining).toBe(2)
})
