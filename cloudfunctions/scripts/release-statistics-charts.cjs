// 本轮仅admin代码与静态页面；不迁移、不改数据/权限/网络，不输出密钥。
process.env.DEBUG=''
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {protect,managementClient,call}=require('./business-admin.cjs')
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'.local-tools/statistics-restoration-20261207'),envId='sports-project-dev-d0c0vbf2ec085',site='https://'+envId+'-1318275899.tcloudbaseapp.com'
const resultFile=path.join(root,'docs/statistics-restoration-result-2026-12-07.json')
let phase='start'
function record(name,value){const current=fs.existsSync(resultFile)?JSON.parse(fs.readFileSync(resultFile,'utf8')):{date:'2026-12-07',environmentId:envId,databaseMigration:false,changedFunctions:['admin'],cloudWritesAuthorized:true};current[name]=value;fs.writeFileSync(resultFile,JSON.stringify(current,null,2)+'\n')}
function account(){const state=JSON.parse(protect(JSON.parse(fs.readFileSync(path.join(root,'.local-tools/account-reset-20261207/state.protected.json'),'utf8')).protectedState,true));const a=state.accounts.find(a=>a.role==='administrator');assert(a?.username&&a.password);return a}
async function main(){
 fs.mkdirSync(dir,{recursive:true})
 if(process.argv.includes('--backup')){
  phase='backup';const client=managementClient(),zip=path.join(dir,'admin-before.zip')
  if(!fs.existsSync(zip)){
   const cfg=await client.GetFunction({EnvId:envId,FunctionName:'admin',ShowCode:'FALSE'});assert.equal(cfg.Status,'Active')
   const download=await client.DownloadFunction({EnvId:envId,FunctionName:'admin',Qualifier:'$LATEST'});assert(download.Url&&!download.SCFErrorCode)
   const response=await fetch(download.Url,{signal:AbortSignal.timeout(120000)});assert(response.ok);const bytes=Buffer.from(await response.arrayBuffer())
   fs.writeFileSync(zip,bytes,{flag:'wx'});fs.writeFileSync(path.join(dir,'admin-before.protected.json'),JSON.stringify({protectedConfig:protect(JSON.stringify(cfg))})+'\n',{flag:'wx'})
  }
  if(!fs.existsSync(path.join(dir,'index-before.html'))){const r=await fetch(site+'/?statisticsBackup=20261207',{signal:AbortSignal.timeout(30000)});assert(r.ok);const html=await r.text();assert(html.includes('<html'));fs.writeFileSync(path.join(dir,'index-before.html'),html,{flag:'wx'})}
  record('backup',{completed:true,folder:'.local-tools/statistics-restoration-20261207/',bytes:fs.statSync(zip).size});console.log(JSON.stringify({backupCompleted:true}));return
 }
 if(process.argv.includes('--verify-config')){
  phase='readback';const before=JSON.parse(protect(JSON.parse(fs.readFileSync(path.join(dir,'admin-before.protected.json'),'utf8')).protectedConfig,true)),actual=await managementClient().GetFunction({EnvId:envId,FunctionName:'admin',ShowCode:'FALSE'})
  assert.equal(actual.Status,'Active');for(const key of ['Environment','Runtime','MemorySize','Timeout','VpcConfig','PublicNetConfig','Role','ClsLogsetId','ClsTopicId'])assert.deepEqual(actual[key],before[key],key)
  record('functionReadback',{active:true,configurationUnchanged:true,requestId:actual.RequestId});console.log(JSON.stringify({adminActive:true,configurationUnchanged:true}));return
 }
 if(process.argv.includes('--verify-api')){
  phase='real_api';const a=account(),session=await call('auth','login',[a.username,a.password]);assert(session.roles.includes('administrator'))
  const started=Date.now(),stats=await call('admin','getStatistics',[{page:1,pageSize:20,itemCode:'vital'}],session.accessToken),charts=stats.charts
  assert(charts?.cohort&&charts.colleges.length>0);assert.equal(charts.pageSize,20);assert(charts.colleges.length<=20);assert.equal(charts.projects.length,6)
  for(const college of charts.colleges)for(const item of college.items){if(item.averageScore!==null)assert(item.averageScore>=0&&item.averageScore<=100);if(item.failureRate!==null)assert(item.failureRate>=0&&item.failureRate<=100);if(item.box){assert.equal(item.box.length,5);assert(item.box.every((v,i)=>Number.isFinite(v)&&(i===0||v>=item.box[i-1])))}}
  const result={passed:true,cohort:charts.cohort,totalColleges:charts.totalColleges,pageColleges:charts.colleges.length,chartPageSize:charts.pageSize,durationMs:Date.now()-started};record('cloudApi',result);console.log(JSON.stringify(result));return
 }
 if(process.argv.includes('--verify-local')||process.argv.includes('--verify-cloud')){
  const local=process.argv.includes('--verify-local'),url=local?'http://127.0.0.1:5173':site,a=local?{username:'admin',password:'123456'}:account();phase=local?'local_browser':'cloud_browser'
  const {chromium}=require('../../admin-web/node_modules/@playwright/test'),browser=await chromium.launch({headless:true,channel:'msedge'})
  try{
   const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true}),errors=[];page.on('pageerror',()=>errors.push('SCRIPT_ERROR'))
   await page.goto(url+'/?statistics=20261207#login',{waitUntil:'networkidle'});await page.getByPlaceholder('请输入管理员账号').fill(a.username);await page.getByPlaceholder('请输入密码',{exact:true}).fill(a.password);await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByRole('heading',{name:'工作概览',exact:true}).waitFor()
   await page.goto(url+'/#statistics');await page.getByTestId('statistics-heatmap').locator('canvas').first().waitFor({timeout:30000});await page.screenshot({path:path.join(dir,local?'local-summary.png':'cloud-summary.png'),fullPage:true,animations:'disabled'})
   await page.getByText('单项分析',{exact:true}).click();await page.getByTestId('statistics-radar').locator('canvas').first().waitFor();await page.getByTestId('statistics-boxplot').locator('canvas').first().waitFor()
   const pending=page.waitForEvent('download');await page.getByRole('button',{name:'导出报表',exact:true}).click();const download=await pending,stream=await download.createReadStream(),chunks=[];for await(const part of stream)chunks.push(part)
   const ExcelJS=require('../../admin-web/node_modules/exceljs'),book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.concat(chunks));assert.deepEqual(book.worksheets.map(s=>s.name),['体质数据','学院项目热力图','能力得分雷达图','原始值箱线图']);assert(book.getWorksheet('原始值箱线图').rowCount>1)
   await page.screenshot({path:path.join(dir,local?'local-single.png':'cloud-single.png'),fullPage:true,animations:'disabled'});assert.equal(errors.length,0)
   const result={passed:true,charts:['heatmap','radar','boxplot'],xlsxSheets:4,pageErrors:errors.length};record(local?'localBrowser':'cloudBrowser',result);console.log(JSON.stringify({target:local?'127.0.0.1:5173':site,...result}))
  }finally{await browser.close()}return
 }
}
if(require.main===module)main().catch(e=>{try{fs.writeFileSync(path.join(dir,'error.protected.json'),JSON.stringify({phase,protectedError:protect(String(e.message||''))})+'\n')}catch{}console.error(JSON.stringify({success:false,phase,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:e.name||'STATISTICS_RELEASE_FAILED'}));process.exitCode=1})
