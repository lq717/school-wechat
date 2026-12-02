// 真实页面处理器 -> Service -> 云函数。凭据只在本机 DPAPI 和进程内存中存在。
process.env.DEBUG=''
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createRequire}=require('node:module')
const {load,protect,call}=require('./business-admin.cjs')
const automator=createRequire(path.resolve(__dirname,'../../.local-tools/miniprogram-automation/package.json'))('miniprogram-automator')
const file=path.resolve(__dirname,'../.env.native-pages.local'),resultFile=path.resolve(__dirname,'../../docs/miniprogram-pages-result-2026-11-28.json')
let state,phase='local_state'
function save(){fs.writeFileSync(file,JSON.stringify({protectedState:protect(JSON.stringify(state))})+'\n')}
function record(check){if(!state.checks.includes(check))state.checks.push(check);save();fs.writeFileSync(resultFile,JSON.stringify({marker:state.marker,checks:state.checks,startAt:state.startAt,administratorSessionSource:'real_CloudBase_password_login_via_existing_HTTP_gateway',cameraScanTested:false,physicalDeviceTested:false},null,2)+'\n');console.log(JSON.stringify({passed:true,check}))}
async function waitRoute(mp,route){for(let i=0;i<30;i++){if(await mp.evaluate(expected=>{const p=getCurrentPages().slice(-1)[0];return p?.route===expected&&p.data.loading!==true},route))return;await new Promise(resolve=>setTimeout(resolve,300))}throw Object.assign(new Error(),{code:'PAGE_NAVIGATION_TIMEOUT'})}
async function main(){
 state=fs.existsSync(file)?JSON.parse(protect(JSON.parse(fs.readFileSync(file,'utf8')).protectedState,true)):{marker:'LSNU-PAGES-20261128',checks:[]}
 assert.equal(state.marker,'LSNU-PAGES-20261128')
 if(process.argv.includes('--prepare')){
  phase='admin_login';const admin=load();state.adminSession=await call('auth','login',[admin.username,protect(admin.protectedPassword,true)]);assert(state.adminSession.roles.includes('administrator'));save()
  if(!state.round){phase='create_demo_round';state.round=await call('admin','createRound',[{name:'LSNU页面联调轮次（非正式）',academicYear:'2026—2027'}],state.adminSession.accessToken);save()}
  if(!state.slot){
   phase='create_demo_session';const start=Math.ceil((Date.now()+180000)/60000)*60000,end=start+1800000,sh=t=>new Date(t+8*3600000).toISOString();state.startAt=start
   state.slot=await call('admin','saveSession',[{roundId:state.round.id,title:'LSNU页面联调场次（非正式）',location:'页面联调专用地点',date:sh(start).slice(0,10),startTime:sh(start).slice(11,16),endTime:sh(end).slice(11,16),bookingDeadline:new Date(start-1000).toISOString(),cancelUntil:new Date(start-1000).toISOString(),capacity:1,state:'open'}],state.adminSession.accessToken);save()
  }
  console.log(JSON.stringify({prepared:true,checkinAt:new Date(state.startAt).toISOString(),waitMs:Math.max(0,state.startAt-Date.now())}));return
 }
 if(process.argv.includes('--summary')){console.log(JSON.stringify({checks:state.checks,waitMs:Math.max(0,state.startAt-Date.now())}));return}
 const mp=await automator.connect({wsEndpoint:'ws://127.0.0.1:5740'})
 const watchdog=setTimeout(()=>{console.error(JSON.stringify({passed:false,phase,code:'PAGE_AUTOMATION_TIMEOUT'}));process.exit(1)},60000)
 try{
  const context=await mp.evaluate(()=>wx.getAccountInfoSync().miniProgram.appId);assert.equal(context,'wx10df80d6d2eb526a')
  if(process.argv.includes('--book')){
   const demo=JSON.parse(protect(JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.env.business-demo.local'),'utf8')).protectedState,true)),student=demo.students[0]
   if(!state.checks.includes('student_login_page_real_credentials')){
   phase='student_login_page';await mp.reLaunch('/pages/account-login/account-login?role=student')
   const login=await mp.evaluate(async(account,password)=>{const p=getCurrentPages().slice(-1)[0];p.inputAccount({detail:{value:account}});p.inputPassword({detail:{value:password}});await p.submit();return{error:!!p.data.error,passwordCleared:p.data.password===''}},student.username,student.password)
   assert(!login.error&&login.passwordCleared);record('student_login_page_real_credentials')
   }
   phase='select_session_page';await mp.switchTab('/pages/sessions/sessions')
   const selected=await mp.evaluate(async id=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();const slot=p.data.slots.find(s=>s.id===id);if(!slot)return{found:false};p.selectSlot({currentTarget:{dataset:{id}}});return{found:true,open:slot.status==='open',newRoundUnblocked:!slot.activeBookingId}},state.slot.id)
   assert(selected.found&&selected.open&&selected.newRoundUnblocked)
   // 导航由页面事件处理器发起；等待真实确认页完成加载。
   await waitRoute(mp,'pages/booking-confirm/booking-confirm')
   phase='submit_confirmation_page'
   const submitted=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];if(p.route!=='pages/booking-confirm/booking-confirm')return{correctPage:false};await p.refresh();const ready=!!p.data.student&&!!p.data.slot&&!p.data.error;if(!ready)return{correctPage:true,ready:false};await p.submit();return{correctPage:true,ready:true,error:!!p.data.submitError}})
   if(!submitted.correctPage||!submitted.ready||submitted.error)console.log(JSON.stringify({confirmationState:submitted}))
   assert(submitted.correctPage&&submitted.ready&&!submitted.error)
   await waitRoute(mp,'pages/booking-detail/booking-detail')
   const booking=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];if(p.route!=='pages/booking-detail/booking-detail')return{passed:false};await p.refresh();const b=p.data.booking;return b&&b.status==='reserved'?{passed:true,id:b.id,credential:b.credential,slotId:b.slotId}:{passed:false}})
   assert(booking.passed&&booking.credential&&booking.slotId===state.slot.id);state.booking=booking;save();record('session_selection_confirmation_and_reserved_detail')
   return
  }
  if(process.argv.includes('--checkin')){
   assert(state.booking?.id);if(Date.now()<state.startAt){console.log(JSON.stringify({waitingForCheckin:true,waitMs:state.startAt-Date.now()}));return}
   phase='save_student_session';state.studentSession=await mp.evaluate(()=>wx.getStorageSync('fitness-cloudbase-session-v1'));assert(state.studentSession?.accessToken);save()
   // 管理员使用真实平台签发的 Web 登录会话测试共用接口；不更换学生微信绑定。
   phase='checkin_page';await mp.evaluate(session=>wx.setStorageSync('fitness-cloudbase-session-v1',session),state.adminSession)
   try{
    await mp.reLaunch('/admin/pages/checkin/checkin?sessionId='+encodeURIComponent(state.slot.id))
    const lookup=await mp.evaluate(async credential=>{const p=getCurrentPages().slice(-1)[0];p.input({detail:{value:credential}});await p.lookup(false);return{found:!!p.data.booking,canCheckin:!!p.data.booking?.canCheckin,hasError:!!p.data.actionError}},state.booking.credential)
    assert(lookup.found&&lookup.canCheckin&&!lookup.hasError);record('staff_manual_credential_lookup_page')
    const checked=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];p.ask();if(!p.data.dialog)return{passed:false};await p.confirm();return{passed:p.data.booking?.status==='checked_in'&&!p.data.actionError&&!p.data.dialog,canCheckin:!!p.data.booking?.canCheckin}})
    assert(checked.passed&&!checked.canCheckin);record('staff_confirmation_page_checkin')
   }finally{await mp.evaluate(session=>wx.setStorageSync('fitness-cloudbase-session-v1',session),state.studentSession)}
   phase='student_checked_in_page';await mp.reLaunch('/pages/booking-detail/booking-detail?id='+encodeURIComponent(state.booking.id))
   const status=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();return{checkedIn:p.data.booking?.status==='checked_in',hasError:!!p.data.error}});assert(status.checkedIn&&!status.hasError);record('student_detail_observes_page_checkin')
   phase='student_results_page';await mp.reLaunch('/pages/results/results')
   const result=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();return{hasReport:!!p.data.selected,hasError:!!p.data.error}});assert(result.hasReport&&!result.hasError);record('student_results_page_real_report')
   await mp.reLaunch('/pages/index/index');return
  }
  throw Object.assign(new Error(),{code:'ACTION_REQUIRED'})
 }finally{clearTimeout(watchdog);await mp.disconnect()}
}
main().catch(e=>{try{fs.writeFileSync(path.resolve(__dirname,'../.env.native-pages-error.local'),JSON.stringify({phase,protectedDiagnostic:protect(String(e.message||''))})+'\n')}catch{}console.error(JSON.stringify({passed:false,phase,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:e.name||'NATIVE_PAGE_FAILED'}));process.exitCode=1})
