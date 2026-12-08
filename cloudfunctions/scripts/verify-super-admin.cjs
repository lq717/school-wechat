// 使用本机加密密码验证唯一超管。禁止注入伪造会话或输出凭据。
process.env.DEBUG=''
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),{createRequire}=require('node:module')
const {load,protect,managementClient}=require('./business-admin.cjs')
const root=path.resolve(__dirname,'../..'),resultFile=path.join(root,'docs/super-admin-result-2026-11-29.json')
let phase='start'
function record(name){let s=fs.existsSync(resultFile)?JSON.parse(fs.readFileSync(resultFile,'utf8')):{username:'lsnu_admin',checks:[]};if(!s.checks.includes(name))s.checks.push(name);fs.writeFileSync(resultFile,JSON.stringify(s,null,2)+'\n');console.log(JSON.stringify({passed:true,check:name}))}
async function main(){
 const account=load()
 if(process.argv.includes('--native')){
  phase='native_connection';const auto=createRequire(path.join(root,'.local-tools/miniprogram-automation/package.json'))('miniprogram-automator'),mp=await auto.connect({wsEndpoint:'ws://127.0.0.1:5740'})
  try{
   assert.equal(await mp.evaluate(()=>wx.getAccountInfoSync().miniProgram.appId),'wx10df80d6d2eb526a')
   phase='native_password_login';await mp.reLaunch('/pages/account-login/account-login?role=super')
   const ok=await mp.evaluate(async(username,password)=>{const p=getCurrentPages().slice(-1)[0];p.inputAccount({detail:{value:username}});p.inputPassword({detail:{value:password}});await p.submit();return !p.data.error&&p.data.password===''},account.username,protect(account.protectedPassword,true));assert(ok)
   phase='native_workbench';for(let i=0;i<50;i++){if(await mp.evaluate(()=>getCurrentPages().slice(-1)[0]?.route==='admin/pages/accounts/accounts'))break;await new Promise(r=>setTimeout(r,200))}await mp.evaluate(async()=>getCurrentPages().slice(-1)[0].teacher());let ready=false;for(let i=0;i<50;i++){ready=await mp.evaluate(()=>{const p=getCurrentPages().slice(-1)[0];return p?.route==='admin/pages/workbench/workbench'&&!p.data.loading&&!p.data.error});if(ready)break;await new Promise(r=>setTimeout(r,300))}assert(ready)
   const superRole=await mp.evaluate(async()=>{const s=wx.getStorageSync('fitness-cloudbase-session-v1'),r=await wx.cloud.callFunction({name:'auth',data:{action:'getSession',args:[],accessToken:s.accessToken}});return r.result?.success===true&&r.result.data.roles.includes('super_administrator')&&r.result.data.roles.includes('administrator')});assert(superRole);record('native_developer_wechat_password_login_and_super_admin_workbench')
  }finally{await mp.disconnect()}
 }else if(process.argv.includes('--web')){
  phase='web_password_login';const {chromium}=createRequire(path.join(root,'admin-web/package.json'))('@playwright/test'),browser=await chromium.launch({channel:'msedge',headless:true})
  try{
   const page=await browser.newPage();await page.goto('https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com/',{waitUntil:'networkidle'});await page.getByPlaceholder('请输入管理员账号').fill(account.username);await page.getByPlaceholder('请输入密码',{exact:true}).fill(protect(account.protectedPassword,true));await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('aside').getByText('账号管理',{exact:true}).waitFor();await page.locator('aside').getByText('账号管理',{exact:true}).click();phase='web_owner_label';const row=page.locator('tr').filter({hasText:'lsnu_admin'});await row.getByText('超级管理员',{exact:true}).waitFor();record('hosted_web_real_login_and_owner_super_administrator_label')
  }finally{await browser.close()}
 }else if(process.argv.includes('--config')){
  phase='preserved_runtime';const old=JSON.parse(protect(JSON.parse(fs.readFileSync(path.join(root,'.local-tools/super-admin-release-20261129/auth.protected.json'),'utf8')).protectedConfig,true)),now=await managementClient().GetFunction({EnvId:'sports-project-dev-d0c0vbf2ec085',FunctionName:'auth',ShowCode:'FALSE'});assert.equal(now.Status,'Active');for(const key of ['Environment','Runtime','MemorySize','Timeout','VpcConfig','PublicNetConfig','Role','ClsLogsetId','ClsTopicId'])assert.deepEqual(now[key],old[key]);record('auth_active_original_environment_tls_pool_network_role_logs_preserved')
 }else throw Object.assign(new Error(),{code:'ACTION_REQUIRED'})
}
main().catch(e=>{console.error(JSON.stringify({passed:false,phase,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:e.name||'SUPER_ADMIN_CHECK_FAILED'}));process.exitCode=1})
