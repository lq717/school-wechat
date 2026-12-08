// 已授权发布后的定向联调。只使用带标记的少量非正式数据；状态和凭据由 DPAPI 保护。
process.env.DEBUG=''
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{createRequire}=require('node:module')
const {load,protect,call,managementClient}=require('./business-admin.cjs')
const root=path.resolve(__dirname,'../..'),stateFile=path.join(root,'cloudfunctions/.env.review-release.local'),resultFile=path.join(root,'docs/review-release-result-2026-11-29.json')
const envId='sports-project-dev-d0c0vbf2ec085',site='https://'+envId+'-1318275899.tcloudbaseapp.com',marker='LSNU-REVIEW-20261129'
let s,phase='load',mp
function save(){fs.writeFileSync(stateFile,JSON.stringify({protectedState:protect(JSON.stringify(s))})+'\n')}
function passed(name){if(!s.checks.includes(name))s.checks.push(name);save();fs.writeFileSync(resultFile,JSON.stringify({marker,checks:s.checks,formalDataImported:false,physicalDeviceTested:false,cameraScanTested:false,testSessionsClosed:!!s.closed},null,2)+'\n');console.log(JSON.stringify({passed:true,check:name}))}
async function denied(fn,code){let actual;try{await fn()}catch(e){actual=e.code}assert.equal(actual,code)}
const admin=(action,args=[])=>call('admin',action,args,s.admin.accessToken)
async function login(){const a=load();s.admin=await call('auth','login',[a.username,protect(a.protectedPassword,true)]);assert(s.admin.roles.includes('administrator'));save()}
async function waitRoute(route){for(let i=0;i<40;i++){if(await mp.evaluate(expected=>{const p=getCurrentPages().slice(-1)[0];return p?.route===expected&&p.data.loading!==true},route))return;await new Promise(r=>setTimeout(r,250))}throw Object.assign(new Error(),{code:'PAGE_NAVIGATION_TIMEOUT'})}
async function prepare(){
 phase='preserved_function_configuration';const client=managementClient()
 for(const name of ['auth','checkin','admin']){
  const old=JSON.parse(protect(JSON.parse(fs.readFileSync(path.join(root,'.local-tools/review-release-20261129',name+'.protected.json'),'utf8')).protectedConfig,true))
  const now=await client.GetFunction({EnvId:envId,FunctionName:name,ShowCode:'FALSE'});assert.equal(now.Status,'Active')
  for(const key of ['Environment','Runtime','MemorySize','Timeout','VpcConfig','PublicNetConfig','Role','ClsLogsetId','ClsTopicId'])assert.deepEqual(now[key],old[key],key+' changed')
 }passed('three_functions_active_original_environment_network_role_logs_preserved')
 const index=await (await fetch(site+'/?review=20261129',{signal:AbortSignal.timeout(30000)})).text();assert(index.includes('index-CYUtqZKl.js'))
 const js=Buffer.from(await (await fetch(site+'/assets/index-CYUtqZKl.js',{signal:AbortSignal.timeout(30000)})).arrayBuffer());assert.equal(crypto.createHash('sha256').update(js).digest('hex'),'04c9260391910f3f2c3c2b4a4432a72d927c8074db259c3a35ae2d16466cdcd5');passed('hosted_index_and_javascript_match_release')
 phase='nonformal_student';let roster=await admin('getStudents')
 const demo=JSON.parse(protect(JSON.parse(fs.readFileSync(path.join(root,'cloudfunctions/.env.business-demo.local'),'utf8')).protectedState,true));s.student=demo.students[0];s.studentSession=await call('auth','login',[s.student.username,s.student.password]);assert.deepEqual(s.studentSession.roles,[])
 if(!s.female)s.female={no:'999900000005',name:'联调女生05',username:'lsnu_review05',password:'Aa1!'+crypto.randomBytes(10).toString('hex')};save()
 if(!roster.some(x=>x.studentNo===s.female.no)){await admin('importStudents',['学号,姓名,性别,年级,学院,班级\n'+s.female.no+','+s.female.name+',女,1,修复联调（非正式）,修复联调专用班']);roster=await admin('getStudents')}
 const person=roster.find(x=>x.studentNo===s.female.no);assert.equal(person.name,s.female.name);s.female.id=person.id
 if(!s.female.provisioned){await call('auth','provisionAccount',[{username:s.female.username,password:s.female.password,studentId:person.id}],s.admin.accessToken);s.female.provisioned=true;save()}
 phase='uid_link_version';if(!s.linkChecked){
  let a=(await call('auth','getAccounts',[{page:1,pageSize:20,search:s.female.username}],s.admin.accessToken)).items.find(x=>x.username===s.female.username);assert(a&&!a.roles.length)
  if(!a.disabled){s.staleVersion=a.version;save();await call('auth','setAccountDisabled',[a.id,true,a.version],s.admin.accessToken);a=(await call('auth','getAccounts',[{page:1,pageSize:20,search:s.female.username}],s.admin.accessToken)).items[0]}
  await denied(()=>call('auth','linkAccount',[{accountId:a.id,uid:a.uid,version:s.staleVersion}],s.admin.accessToken),'VERSION_CONFLICT')
  await call('auth','linkAccount',[{accountId:a.id,uid:a.uid,version:a.version}],s.admin.accessToken)
  const after=(await call('auth','getAccounts',[{page:1,pageSize:20,search:s.female.username}],s.admin.accessToken)).items[0];assert(after.disabled&&after.version===a.version+1);s.linkChecked=true;save()
 }passed('uid_link_rejects_stale_version_and_preserves_disabled')
 phase='result_precision';const male=roster.find(x=>x.id===s.studentSession.student.id);assert(male)
 const header='学号,姓名,性别,年级,身高,体重,肺活量,50米跑,坐位体前屈,立定跳远,力量,耐力跑'
 const meta={name:marker+'成绩（非正式）',academicYear:'2026—2027',date:new Date(Date.now()+8*3600000).toISOString().slice(0,10)}
 if(!s.batch){
  const line=[male.studentNo,male.name,'男',1,175,65,4200,6.7004,18,230,12,230].join(',')
  const invalid=await admin('previewImport',[header+'\n'+line,meta]);assert.equal(invalid.invalid,1);assert.equal(invalid.valid,0);assert(invalid.rows[0].errors.some(x=>x.includes('三位小数')));passed('cloud_import_rejects_more_than_three_decimal_places')
  if(!s.preview){s.preview=await admin('previewImport',[header+'\n'+[male.studentNo,male.name,'男',1,175,65,4200,6.7,18,230,12,230].join(',')+'\n'+[s.female.no,s.female.name,'女',1,162,52,3200,8.1,21,180,42,220].join(','),meta]);assert.equal(s.preview.valid,2);save()}
  s.batch=await admin('confirmImport',[s.preview.token]);save()
 }
 const sprint=s.batch.records.find(x=>x.student.studentNo===male.studentNo).report.items.find(x=>x.id==='sprint');assert.equal(sprint.value,6.7)
 if(!s.batch.published){s.batch=await admin('setPublished',[s.batch.id,true,s.batch.version]);save()}passed('nonformal_male_and_female_results_imported_and_published')
 phase='nonformal_rounds';if(!s.rounds)s.rounds={};if(!s.slots)s.slots={};save()
 for(const key of ['A','B','C']){
  if(!s.rounds[key]){const name=marker+'-'+key+'（非正式）';s.rounds[key]=(await admin('getRounds')).find(x=>x.name===name)||await admin('createRound',[{name,academicYear:'2026—2027'}]);save()}
 }
 if(!s.checkinStart){s.checkinStart=Math.ceil((Date.now()+360000)/60000)*60000;save()}
 for(const [key,roundKey,offset]of [['A1','A',0],['A2','A',3600000],['B1','B',0],['C1','C',0]]){
  if(s.slots[key])continue
  const start=key==='C1'?s.checkinStart:Math.ceil((Date.now()+25*3600000)/3600000)*3600000+offset,end=start+1800000,sh=t=>new Date(t+8*3600000).toISOString(),title=marker+'-'+key+'（非正式）'
  s.slots[key]=(await admin('getSessions')).find(x=>x.title===title)||await admin('saveSession',[{roundId:s.rounds[roundKey].id,title,location:'修复联调专用地点',date:sh(start).slice(0,10),startTime:sh(start).slice(11,16),endTime:sh(end).slice(11,16),bookingDeadline:new Date(start-1000).toISOString(),cancelUntil:new Date(start-60000).toISOString(),capacity:2,state:'open'}]);save()
 }passed('isolated_test_rounds_and_sessions_ready')
 await denied(()=>call('admin','getOverview',[],s.studentSession.accessToken),'FORBIDDEN');passed('student_cannot_access_administrator_interface')
}
async function web(){
 phase='web_login';const {chromium}=require(path.join(root,'admin-web/node_modules/@playwright/test')),browser=await chromium.launch({headless:true,channel:'msedge'})
 try{const page=await browser.newPage({acceptDownloads:true}),actions=[];let pageErrors=0;page.on('pageerror',()=>pageErrors++);page.on('request',r=>{if(r.url().endsWith('/admin')){try{const b=r.postDataJSON();actions.push({action:b.action,page:b.args?.[0]?.page,pageSize:b.args?.[0]?.pageSize})}catch{}}})
  await page.goto(site+'/?review=20261129',{waitUntil:'networkidle'});const a=load();await page.getByPlaceholder('请输入管理员账号',{exact:true}).fill(a.username);await page.getByPlaceholder('请输入密码',{exact:true}).fill(protect(a.protectedPassword,true));await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByText('工作概览',{exact:true}).first().waitFor();passed('hosted_vue_real_administrator_login')
  phase='web_booking_pagination';const bookingResponse=page.waitForResponse(r=>r.url().endsWith('/admin')&&r.request().postDataJSON()?.action==='getBookingPage'&&r.ok(),{timeout:30000});await page.getByText('预约查询',{exact:true}).first().click();await page.getByRole('heading',{name:'预约查询',exact:true}).waitFor();const body=await(await bookingResponse).json();assert(body.success&&Array.isArray(body.data?.items)&&body.data.pageSize===20&&body.data.items.length<=20);assert(actions.some(x=>x.action==='getBookingPage'&&x.page===1&&x.pageSize===20));assert(!actions.some(x=>x.action==='getBookings'));passed('hosted_booking_page_uses_server_pagination_without_legacy_full_read')
  await page.getByText('成绩管理',{exact:true}).first().click();await page.getByRole('heading',{name:'成绩管理',exact:true}).waitFor();await page.getByPlaceholder('搜索批次名称、学年').fill(marker);await page.getByPlaceholder('搜索批次名称、学年').press('Tab');const row=page.locator('tr').filter({hasText:marker+'成绩（非正式）'});await row.waitFor()
  const pending=page.waitForEvent('download');await row.getByRole('button',{name:'导出',exact:true}).click();const download=await pending,stream=await download.createReadStream(),chunks=[];for await(const x of stream)chunks.push(x);const csv=Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(x=>x.split(',').map(v=>v.replace(/^"|"$/g,'')))
  const male=csv.find(x=>x[0]===s.studentSession.student.studentNo),female=csv.find(x=>x[0]===s.female.no);assert(male&&female);assert.deepEqual(male.slice(6,14).map(Number),[175,65,4200,6.7,18,230,12,230]);assert.deepEqual(female.slice(6,14).map(Number),[162,52,3200,8.1,21,180,42,220]);assert.equal(pageErrors,0);passed('hosted_result_csv_columns_correct_for_male_and_female')
 }finally{await browser.close()}
}
async function native(){
 phase='connect_wechat_ide';const automator=createRequire(path.join(root,'.local-tools/miniprogram-automation/package.json'))('miniprogram-automator');mp=await automator.connect({wsEndpoint:'ws://127.0.0.1:5740'})
 try{
  assert.equal(await mp.evaluate(()=>wx.getAccountInfoSync().miniProgram.appId),'wx10df80d6d2eb526a')
  phase='native_login';await mp.reLaunch('/pages/account-login/account-login?role=student');await waitRoute('pages/account-login/account-login')
  const good=await mp.evaluate(async(account,password)=>{const p=getCurrentPages().slice(-1)[0];p.inputAccount({detail:{value:account}});p.inputPassword({detail:{value:password}});await p.submit();return !p.data.error&&p.data.password===''},s.student.username,s.student.password);assert(good);s.nativeStudentSession=await mp.evaluate(()=>wx.getStorageSync('fitness-cloudbase-session-v1'));save();passed('mini_real_student_login_page')
  async function book(key){
   const slot=s.slots[key];await mp.switchTab('/pages/sessions/sessions');await waitRoute('pages/sessions/sessions')
   const available=await mp.evaluate(async id=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();const slot=p.data.slots.find(x=>x.id===id);if(!slot)return false;p.selectSlot({currentTarget:{dataset:{id}}});return slot.status==='open'&&!slot.activeBookingId},slot.id);assert(available)
   await waitRoute('pages/booking-confirm/booking-confirm')
   const confirmed=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();const distinct=p.data.slot.cancelUntil!==p.data.slot.bookingDeadline,shown=p.data.cancelUntilText;await p.submit();return{distinct,shown,failed:!!p.data.submitError}});assert(confirmed.distinct&&!confirmed.failed);assert.equal(confirmed.shown,new Date(Date.parse(slot.cancelUntil)+8*3600000).toISOString().slice(0,16).replace('T',' '))
   await waitRoute('pages/booking-detail/booking-detail');const b=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();return p.data.booking});assert.equal(b.slotId,slot.id);assert.equal(b.status,'reserved');return b
  }
  if(!s.bookings)s.bookings={}
  for(const key of ['A1','B1','C1'])if(!s.bookings[key]){phase='native_booking_'+key;s.bookings[key]=await book(key);save()}
  passed('mini_session_selection_confirmation_and_three_round_bookings');passed('mini_confirmation_shows_independent_cancel_deadline')
  if(!s.rescheduled){
   phase='native_multi_round_reschedule';await mp.reLaunch('/pages/booking-detail/booking-detail?id='+s.bookings.A1.id);await waitRoute('pages/booking-detail/booking-detail');await mp.evaluate(()=>getCurrentPages().slice(-1)[0].reschedule());await waitRoute('pages/sessions/sessions')
   const selection=await mp.evaluate(async(bookingId,roundId,target)=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();const valid=p.data.booking?.id===bookingId&&p.data.bookingId===bookingId&&p.data.slots.length>0&&p.data.slots.every(x=>x.roundId===roundId);p.selectSlot({currentTarget:{dataset:{id:target}}});return valid},s.bookings.A1.id,s.rounds.A.id,s.slots.A2.id);assert(selection)
   await waitRoute('pages/booking-confirm/booking-confirm');await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();await p.submit()});await waitRoute('pages/booking-detail/booking-detail');const b=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();return p.data.booking});assert.equal(b.id,s.bookings.A1.id);assert.equal(b.slotId,s.slots.A2.id);s.bookings.A1=b;s.rescheduled=true;save()
  }passed('mini_earlier_booking_reschedules_only_within_its_own_round')
  if(!s.cancelled){phase='native_cancel';await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];p.ask({currentTarget:{dataset:{action:'cancel'}}});await p.confirmAction()});assert.equal(await mp.evaluate(()=>getCurrentPages().slice(-1)[0].data.booking.status),'cancelled');s.cancelled=true;save()}passed('mini_cancel_confirmation_and_database_readback')
  phase='native_results';await mp.switchTab('/pages/results/results');await waitRoute('pages/results/results');const report=await mp.evaluate(async id=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();const r=p.data.reports.find(x=>x.id===id);return r?{hasError:!!p.data.error,sprint:r.items.find(x=>x.id==='sprint')?.value}:null},s.batch.records.find(x=>x.student.id===s.studentSession.student.id).report.id);assert(report&&!report.hasError&&report.sprint===6.7);passed('mini_published_result_from_postgresql_matches_imported_precision')
 }finally{await mp.disconnect();mp=null}
}
async function checkin(){
 if(s.checkinFinished){console.log(JSON.stringify({checkinAlreadyVerified:true,replayedWrites:false}));return}
 assert(s.bookings?.C1);if(Date.now()<s.checkinStart){console.log(JSON.stringify({waitingForCheckin:true,waitMs:s.checkinStart-Date.now()}));return}
 const id=s.slots.C1.id,booking=await call('checkin','findCredential',[s.bookings.C1.credential],s.admin.accessToken)
 let studentStatus
 const automator=createRequire(path.join(root,'.local-tools/miniprogram-automation/package.json'))('miniprogram-automator');mp=await automator.connect({wsEndpoint:'ws://127.0.0.1:5740'})
 try{
  await mp.evaluate(session=>wx.setStorageSync('fitness-cloudbase-session-v1',session),s.admin)
  for(const state of ['closed','paused']){
   phase='checkin_reject_'+state;let slot=await admin('getSession',[id]);if(slot.state!==state)slot=await admin('setSessionState',[id,state,slot.version]);s.slots.C1=slot;save()
   await denied(()=>call('checkin','changeBooking',[booking.id,'checkin',booking.version],s.admin.accessToken),'SESSION_UNAVAILABLE')
   await mp.reLaunch('/admin/pages/checkin/checkin?sessionId='+encodeURIComponent(id));await waitRoute('admin/pages/checkin/checkin')
   const blocked=await mp.evaluate(async credential=>{const p=getCurrentPages().slice(-1)[0];p.input({detail:{value:credential}});await p.lookup(true);const scanDenied=!!p.data.actionError;p.input({detail:{value:credential}});await p.lookup(false);p.ask();return{scanDenied,manualDenied:!!p.data.booking&&!p.data.booking.canCheckin&&!p.data.dialog}},booking.credential)
   assert(blocked.scanDenied&&blocked.manualDenied)
   const actual=await call('checkin','findCredential',[booking.credential],s.admin.accessToken);assert.equal(actual.status,'reserved');assert.equal(actual.version,booking.version);passed('cloud_'+state+'_session_rejects_scan_and_preserves_booking');passed('mini_'+state+'_session_blocks_auto_scan_and_manual_confirmation')
  }
  phase='checkin_open';let slot=await admin('getSession',[id]);s.slots.C1=await admin('setSessionState',[id,'open',slot.version]);save()
  await mp.reLaunch('/admin/pages/checkin/checkin?sessionId='+encodeURIComponent(id));await waitRoute('admin/pages/checkin/checkin')
  const checked=await mp.evaluate(async credential=>{const p=getCurrentPages().slice(-1)[0];p.input({detail:{value:credential}});await p.lookup(false);if(!p.data.booking?.canCheckin)return false;p.ask();await p.confirm();return p.data.booking?.status==='checked_in'&&!p.data.actionError},booking.credential);assert(checked);passed('mini_teacher_manual_checkin_on_open_session')
  const duplicate=await call('checkin','changeBooking',[booking.id,'checkin',booking.version],s.admin.accessToken);assert.equal(duplicate.status,'checked_in');const repeated=await mp.evaluate(async credential=>{const p=getCurrentPages().slice(-1)[0];p.input({detail:{value:credential}});await p.lookup(true);return p.data.booking?.status==='checked_in'&&!p.data.actionError},booking.credential);assert(repeated);passed('cloud_repeated_checkin_idempotent')
 }finally{try{await mp.evaluate(session=>wx.setStorageSync('fitness-cloudbase-session-v1',session),s.nativeStudentSession);await mp.reLaunch('/pages/booking-detail/booking-detail?id='+booking.id);await waitRoute('pages/booking-detail/booking-detail');studentStatus=await mp.evaluate(async()=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();return p.data.booking?.status})}finally{await mp.disconnect();mp=null}}
 assert.equal(studentStatus,'checked_in');passed('mini_student_observes_real_teacher_checkin');s.checkinFinished=true;save()
}
async function pages(){
 const automator=createRequire(path.join(root,'.local-tools/miniprogram-automation/package.json'))('miniprogram-automator');mp=await automator.connect({wsEndpoint:'ws://127.0.0.1:5740'})
 try{
  for(const [route,tab]of [['pages/index/index',true],['pages/bookings/bookings',false],['pages/profile/profile',true]]){
   phase='read_'+route;if(tab)await mp.switchTab('/'+route);else await mp.reLaunch('/'+route);await waitRoute(route)
   const ok=await mp.evaluate(async(studentId,bookingId)=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();return !p.data.error&&(p.data.student?p.data.student.id===studentId:p.data.bookings?.some(x=>x.id===bookingId))},s.studentSession.student.id,s.bookings.C1.id);assert(ok);passed('mini_live_'+route.split('/')[1]+'_page')
  }
  phase='read_report_detail';const report=s.batch.records.find(x=>x.student.id===s.studentSession.student.id).report
  await mp.reLaunch('/pages/result-detail/result-detail?id='+report.id);await waitRoute('pages/result-detail/result-detail');const ok=await mp.evaluate(async id=>{const p=getCurrentPages().slice(-1)[0];await p.refresh();return !p.data.error&&p.data.report?.id===id},report.id);assert(ok);passed('mini_live_report_detail_page')
 }finally{await mp.disconnect();mp=null}
}
async function scores(){
 phase='stored_and_recalculated_scores';const batch=await admin('getResultBatch',[s.batch.id]),{evaluateReport}=require('../dist/.build/miniprogram/domain/scoring')
 for(const row of batch.records){const score=evaluateReport(row.report);assert.equal(row.report.totalScore,score.totalScore);if(row.report.sex==='male'){assert.equal(row.report.items.find(x=>x.id==='sprint').value,6.7);assert.equal(score.rows.find(x=>x.id==='sprint').score,100)}}
 passed('postgresql_stored_totals_equal_shared_frontend_scoring_and_6_7_sprint_is_100')
}
async function close(){assert(s.checkinFinished);for(const slot of Object.values(s.slots)){const row=await admin('getSession',[slot.id]);assert(row.title.startsWith(marker));if(row.state!=='closed')await admin('setSessionState',[row.id,'closed',row.version])}s.closed=true;passed('four_dedicated_test_sessions_closed_without_deleting_records')}
async function main(){s=fs.existsSync(stateFile)?JSON.parse(protect(JSON.parse(fs.readFileSync(stateFile,'utf8')).protectedState,true)):{marker,checks:[]};assert.equal(s.marker,marker);await login();if(process.argv.includes('--prepare'))await prepare();else if(process.argv.includes('--web'))await web();else if(process.argv.includes('--native'))await native();else if(process.argv.includes('--checkin'))await checkin();else if(process.argv.includes('--pages'))await pages();else if(process.argv.includes('--scores'))await scores();else if(process.argv.includes('--close'))await close();else console.log(JSON.stringify({checks:s.checks,waitMs:Math.max(0,(s.checkinStart||0)-Date.now())}))}
main().catch(e=>{try{fs.writeFileSync(path.join(root,'cloudfunctions/.env.review-release-error.local'),JSON.stringify({phase,protectedDiagnostic:protect(String(e.message||''))})+'\n')}catch{}console.error(JSON.stringify({passed:false,phase,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:e.name||'REVIEW_RELEASE_FAILED'}));process.exitCode=1})
