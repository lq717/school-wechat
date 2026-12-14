// 使用真实站点与真实管理员；不启用 trace/HAR，不记录凭据或请求头。
const {load,protect}=require('./business-admin.cjs')
const {createRequire}=require('node:module'),path=require('node:path')
const {chromium}=createRequire(path.resolve(__dirname,'../../admin-web/package.json'))('@playwright/test')
async function main(){
 const admin=load(),browser=await chromium.launch({headless:true,channel:'msedge'})
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[]
  page.on('pageerror',()=>errors.push('PAGE_SCRIPT_ERROR'))
  await page.goto('https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com/',{waitUntil:'networkidle'})
  await page.getByPlaceholder('请输入管理员账号').fill(admin.username)
  await page.getByPlaceholder('请输入密码',{exact:true}).fill(protect(admin.protectedPassword,true))
  await page.getByRole('button',{name:'登录',exact:true}).click()
  await page.getByText('工作概览',{exact:true}).first().waitFor({state:'visible',timeout:30000})
  const hasSession=await page.evaluate(()=>{
   const raw=sessionStorage.getItem('fitness-cloudbase-session-v1');if(!raw)return false
   try{const s=JSON.parse(raw);return !!s.accessToken&&!!s.refreshToken}catch{return false}
  })
  if(!hasSession||errors.length)throw Object.assign(new Error(),{code:'BROWSER_LOGIN_REJECTED'})
  console.log(JSON.stringify({browserLoginPassed:true,username:admin.username,sessionStored:true,pageErrors:errors.length}))
  for(const [title,action] of [['学生名单','getStudentPage'],['场次配置','getSessionPage'],['账号管理','getAccounts'],['成绩管理','getResultBatchPage']]){
   const response=page.waitForResponse(r=>{
    if(!r.url().startsWith('https://sports-project-dev-d0c0vbf2ec085-1318275899.ap-shanghai.app.tcloudbase.com/')||r.request().method()!=='POST')return false
    try{return JSON.parse(r.request().postData()||'{}').action===action}catch{return false}
   },{timeout:30000})
   await page.locator('aside').getByText(title,{exact:true}).click()
   const result=await (await response).json()
   if(result.success!==true)throw Object.assign(new Error(),{code:'MANAGEMENT_PAGE_READ_FAILED'})
   console.log(JSON.stringify({managementPagePassed:true,title,action}))
  }
  const fresh=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fitness-cloudbase-session-v1')||'null'))
  require('node:fs').writeFileSync(path.resolve(__dirname,'../.env.business-session.local'),JSON.stringify({envId:'sports-project-dev-d0c0vbf2ec085',username:admin.username,protectedSession:protect(JSON.stringify(fresh))},null,2)+'\n')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(JSON.stringify({browserLoginPassed:false,code:e.code||e.name||'BROWSER_CHECK_FAILED'}));process.exitCode=1})
