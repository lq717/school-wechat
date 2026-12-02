// 微信开发者工具 AppService 中真实 wx.cloud 调用，不 Mock 身份或接口。
process.env.DEBUG=''
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createRequire}=require('node:module'),{protect}=require('./business-admin.cjs')
const automator=createRequire(path.resolve(__dirname,'../../.local-tools/miniprogram-automation/package.json'))('miniprogram-automator')
let phase='connect'
const watchdog=setTimeout(()=>{console.error(JSON.stringify({nativePassed:false,phase,code:'NATIVE_AUTOMATION_TIMEOUT'}));process.exit(1)},60000)
async function main(){
 const demo=JSON.parse(protect(JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.env.business-demo.local'),'utf8')).protectedState,true)),student=demo.students[0]
 console.log(JSON.stringify({nativeStage:phase}))
 const mp=await automator.connect({wsEndpoint:'ws://127.0.0.1:5736'})
 const report={native:true,cloudEnv:'sports-project-dev-d0c0vbf2ec085',testedAt:new Date().toISOString(),checks:[]}
 try{
  phase='verify_app_context'
  const context=await mp.evaluate(()=>({appId:wx.getAccountInfoSync().miniProgram.appId,SDKVersion:wx.getSystemInfoSync().SDKVersion}))
  assert.equal(context.appId,'wx10df80d6d2eb526a')
  Object.assign(report,context)
  phase='wx_cloud_student_login';console.log(JSON.stringify({nativeStage:phase}))
  const login=await mp.evaluate((account,password)=>new Promise(resolve=>{
   wx.cloud.init({env:'sports-project-dev-d0c0vbf2ec085',traceUser:false})
   wx.cloud.callFunction({name:'auth',config:{env:'sports-project-dev-d0c0vbf2ec085'},data:{action:'login',args:[account,password]},success(response){
    const b=response.result
    if(!b||!b.success){resolve({passed:false,code:b&&b.error&&b.error.code,message:b&&b.error&&b.error.message});return}
    const s=b.data
    wx.setStorageSync('fitness-cloudbase-session-v1',{uid:s.uid,accessToken:s.accessToken,refreshToken:s.refreshToken,expiresAt:s.expiresAt})
    resolve({passed:true,studentNo:s.student&&s.student.studentNo,roles:s.roles})
   },fail(error){resolve({passed:false,code:'WX_CLOUD_CALL_FAILED',errCode:error.errCode,message:error.errMsg})}})
  }),student.username,student.password)
  if(!login.passed){
   fs.writeFileSync(path.resolve(__dirname,'../.env.native-diagnostic.local'),JSON.stringify({protectedDiagnostic:protect(JSON.stringify(login))})+'\n')
   const m=String(login.message||'')
   const platformCode=m.match(/errCode:\s*(-\d+)/)?.[1]
   const category=/初始化|init.*first|not.*init/i.test(m)?'CLOUD_NOT_INITIALIZED':/环境|environment|env.*not/i.test(m)?'CLOUD_ENVIRONMENT_ERROR':/权限|permission|unauthor|appid/i.test(m)?'CLOUD_ACCESS_PERMISSION':/不存在|not.*found|function.*not/i.test(m)?'CLOUD_FUNCTION_UNAVAILABLE':'OTHER_WX_CLOUD_ERROR'
   fs.writeFileSync(path.resolve(__dirname,'../../docs/miniprogram-native-result-2026-11-28.json'),JSON.stringify({...report,passed:false,phase,code:login.code||'NATIVE_LOGIN_FAILED',nativeErrorCode:login.errCode,platformCode,category},null,2)+'\n')
   throw Object.assign(new Error(),{code:login.code||'NATIVE_LOGIN_FAILED',nativeErrorCode:login.errCode,platformCode,category})
  }
  assert.equal(login.studentNo,student.no);assert.deepEqual(login.roles,[]);report.checks.push('real_wx_cloud_student_password_login')
  phase='student_native_business_reads';console.log(JSON.stringify({nativeStage:phase}))
  const reads=await mp.evaluate(()=>{
   const s=wx.getStorageSync('fitness-cloudbase-session-v1')
   const request=(name,action)=>new Promise(resolve=>wx.cloud.callFunction({name,config:{env:'sports-project-dev-d0c0vbf2ec085'},data:{action,args:[],accessToken:s.accessToken},success(r){const b=r.result;resolve(b&&b.success?{passed:true,data:b.data}:{passed:false,code:b&&b.error&&b.error.code})},fail(){resolve({passed:false,code:'WX_CLOUD_READ_FAILED'})}}))
   return Promise.all([request('appointment','getBookings'),request('fitness','getReports')]).then(([bookings,reports])=>({bookingsPassed:bookings.passed,reportsPassed:reports.passed,bookingCount:bookings.data&&bookings.data.length,checkedIn:!!(bookings.data&&bookings.data.some(b=>b.status==='checked_in')),reportCount:reports.data&&reports.data.length,numericScore:!!(reports.data&&reports.data.some(r=>typeof r.totalScore==='number')),errorCode:bookings.code||reports.code}))
  })
  assert(reads.bookingsPassed&&reads.reportsPassed&&reads.checkedIn&&reads.numericScore)
  report.checks.push('real_wx_cloud_checked_in_booking_and_results');report.business=reads
  phase='student_pages';await mp.reLaunch('/pages/index/index');report.pagePath=(await mp.currentPage())?.path
  fs.writeFileSync(path.resolve(__dirname,'../../docs/miniprogram-native-result-2026-11-28.json'),JSON.stringify({...report,passed:true},null,2)+'\n')
  console.log(JSON.stringify({...report,passed:true}))
 }finally{await mp.disconnect()}
}
main().catch(e=>{
 try{fs.writeFileSync(path.resolve(__dirname,'../.env.native-automation-error.local'),JSON.stringify({protectedDiagnostic:protect(String(e.message||''))})+'\n')}catch{}
 const message=String(e.message||'').toLowerCase()
 const automationFailure=/timeout|timed out/.test(message)?'AUTOMATION_TIMEOUT':/socket|connection|closed|disconnect/.test(message)?'AUTOMATION_CONNECTION':/wx is not|undefined|not defined/.test(message)?'APP_SERVICE_CONTEXT':undefined
 console.error(JSON.stringify({nativePassed:false,phase,code:e.code||e.name||'MINI_NATIVE_FAILED',nativeErrorCode:e.nativeErrorCode,platformCode:e.platformCode,category:e.category,automationFailure}));process.exitCode=1
}).finally(()=>clearTimeout(watchdog))
