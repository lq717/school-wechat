// Runs real Services against the local SQL backend; never contacts CloudBase.
const fs=require('node:fs'),assert=require('node:assert/strict')
const ts=require('../cloudfunctions/node_modules/typescript')
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file)
const {backendConfig}=require('../miniprogram/config/backend.ts')
backendConfig.useLocalInDevtools=true
const storage=new Map();let cloudCalls=0,requests=0
global.wx={getSystemInfoSync:()=>({platform:'devtools'}),getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),
 getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),
 cloud:{callFunction:()=>{cloudCalls++;throw Error('Cloud is forbidden in local verification')}},
 request:options=>{requests++;if(!options.url.startsWith('http://127.0.0.1:5200/'))throw Error('Non-local request rejected');fetch(options.url,{method:options.method,headers:options.header,body:JSON.stringify(options.data),signal:AbortSignal.timeout(30000)}).then(async r=>options.success({statusCode:r.status,data:await r.json()})).catch(options.fail)}}
const {authService}=require('../miniprogram/services/auth.service.ts'),{callCloud}=require('../miniprogram/services/cloud-client.ts')
const {studentQueryService}=require('../miniprogram/services/student-query.service.ts')
const {notificationService}=require('../miniprogram/services/notification.service.ts')
async function main(){
 const health=await(await fetch('http://127.0.0.1:5200/')).json();assert.equal(health.localDevelopment,true)
 const password='123456'
 await authService.login('student',password,'student')
 assert((await callCloud('auth','getStudent')).name)
 const bookings=await studentQueryService.bookings(1,'all'),reports=await studentQueryService.reports(1)
 assert(bookings.items.length>0&&bookings.items.length<=20);assert(reports.items.length>0&&reports.items.length<=20)
 await callCloud('fitness','getReport',[reports.items[0].id])
 await studentQueryService.slotBrowser({page:1,period:'all'})
 await callCloud('appointment','getExemptRounds')
 const messages=await notificationService.page(1,3);assert(messages.items.length<=3);assert.equal(typeof messages.unread,'number')
 if(messages.items[0]){const notice=await notificationService.detail(messages.items[0].id);assert(notice.readAt);assert(notice.body);const after=await notificationService.page(1,3);assert(after.unread<=messages.unread)}
 await authService.logout()
 await authService.login('teacher',password,'admin')
 const workbench=await callCloud('admin','getWorkbenchPage',[{page:1,pageSize:20}]);assert(Array.isArray(workbench.items))
 const teacherBookings=await callCloud('admin','getBookingPage',[{page:1,pageSize:20}]);assert(teacherBookings.items.length>0&&teacherBookings.items.length<=20)
 await assert.rejects(callCloud('auth','getAccounts',[{page:1,pageSize:20}]),e=>e.code==='FORBIDDEN')
 await authService.logout()
 await authService.login('super',password,'super')
 const accounts=await callCloud('auth','getAccounts',[{page:1,pageSize:20,search:'student'}]);assert.equal(accounts.items.length,1)
 const view=await callCloud('auth','startImpersonation',[accounts.items[0].id]);await callCloud('auth','endImpersonation',[view.id])
 await authService.logout()
 assert.equal(cloudCalls,0)
 console.log(JSON.stringify({passed:true,requests,cloudCalls,student:true,teacher:true,super:true,permissionIsolation:true}))
}
main().catch(e=>{console.error(JSON.stringify({passed:false,code:e.code||'LOCAL_VERIFY_FAILED',message:e.message}));process.exitCode=1})
