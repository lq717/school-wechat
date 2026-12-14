// 在实际托管站点验证新账号；不生成trace、HAR或含凭据截图。
process.env.DEBUG=''
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {protect}=require('./business-admin.cjs'),{chromium}=require('../../admin-web/node_modules/@playwright/test')
const root=path.resolve(__dirname,'../..'),file=path.join(root,'.local-tools/account-reset-20261207/state.protected.json')
let phase='load'
async function main(){
 const state=JSON.parse(protect(JSON.parse(fs.readFileSync(file,'utf8')).protectedState,true)),accounts=state.accounts.filter(a=>process.argv.includes('--only-system')?a.role==='super_administrator':['administrator','college_administrator',...(process.argv.includes('--include-system')?['super_administrator']:[])].includes(a.role))
 const browser=await chromium.launch({headless:true,channel:'msedge'})
 try{for(const a of accounts){
  phase=a.username;const context=await browser.newContext(),page=await context.newPage();let errors=0;page.on('pageerror',()=>errors++)
  try{
   await page.goto('https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com/?accounts=20261207',{waitUntil:'networkidle'})
   assert(await page.locator('script[src*="index-BDXEyy3K.js"]').count())
   await page.getByPlaceholder('请输入管理员账号',{exact:true}).fill(a.username);await page.getByPlaceholder('请输入密码',{exact:true}).fill(a.password);await page.getByRole('button',{name:'登录',exact:true}).click()
   const title=a.role==='super_administrator'?'系统管理':a.role==='administrator'?'工作概览':'本院工作概览';await page.getByRole('heading',{name:title,exact:true}).waitFor({timeout:30000})
   assert.equal(errors,0);console.log(JSON.stringify({webLoginPassed:true,username:a.username,role:a.role}))
  }finally{await context.close()}
 }}finally{await browser.close()}
}
main().catch(e=>{console.error(JSON.stringify({webLoginPassed:false,phase,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:e.name||'WEB_VERIFY_FAILED'}));process.exitCode=1})
