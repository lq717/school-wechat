// 仅创建明确标记的少量联调数据。只通过正式业务接口，不覆盖或清理正式记录。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {protect,call}=require('./business-admin.cjs')
const file=path.resolve(__dirname,'../.env.business-demo.local'),sessionFile=path.resolve(__dirname,'../.env.business-session.local')
let state,phase='local_state'
function save(){fs.writeFileSync(file,JSON.stringify({protectedState:protect(JSON.stringify(state))},null,2)+'\n')}
function load(){if(fs.existsSync(file))return JSON.parse(protect(JSON.parse(fs.readFileSync(file,'utf8')).protectedState,true));return {marker:'LSNU-DEMO-20261128',students:[{no:'999900000001',name:'联调学生甲',username:'lsnu_demo01',password:'Aa1!'+crypto.randomBytes(10).toString('hex')},{no:'999900000002',name:'联调学生乙',username:'lsnu_demo02',password:'Aa1!'+crypto.randomBytes(10).toString('hex')}],checks:[]}}
function record(check){if(!state.checks.includes(check))state.checks.push(check);save();console.log(JSON.stringify({passed:true,check}))}
async function denied(name,action,args,token,codes){try{await call(name,action,args,token);throw Object.assign(new Error(),{code:'EXPECTED_DENIAL_MISSING'})}catch(e){if(!codes.includes(e.code))throw e}}
async function main(){
 state=load();if(state.marker!=='LSNU-DEMO-20261128')throw Object.assign(new Error(),{code:'DEMO_STATE_REJECTED'});save()
 phase='administrator_session'
 const session=JSON.parse(protect(JSON.parse(fs.readFileSync(sessionFile,'utf8')).protectedSession,true)),admin=session.accessToken
 if(process.argv.includes('--prepare')){
  phase='read_students';const students=await call('admin','getStudents',[],admin)
  if(!state.rosterImported){
   if(students.some(p=>state.students.some(s=>s.no===p.studentNo)))throw Object.assign(new Error(),{code:'DEMO_STUDENT_COLLISION'})
   const csv='学号,姓名,性别,年级,学院,班级\n'+state.students.map(s=>`${s.no},${s.name},男,1,联调验证（非正式）,联调专用班`).join('\n')
   phase='import_demo_students';assert.equal(await call('admin','importStudents',[csv],admin),2);state.rosterImported=true;save()
  }
  const current=await call('admin','getStudents',[],admin)
  for(const s of state.students){
   s.id=current.find(p=>p.studentNo===s.no&&p.name===s.name)?.id;if(!s.id)throw Object.assign(new Error(),{code:'DEMO_STUDENT_NOT_FOUND'});save()
   if(!s.provisioned){phase='provision_student';await call('auth','provisionAccount',[{username:s.username,password:s.password,studentId:s.id}],admin);s.provisioned=true;save()}
   s.session=await call('auth','login',[s.username,s.password]);assert.equal(s.session.student.id,s.id);assert.deepEqual(s.session.roles,[]);save()
  }
  record('two_real_student_accounts_and_logins')
  await denied('admin','getOverview',[],state.students[0].session.accessToken,['FORBIDDEN']);record('student_cannot_access_management')
  if(!state.round){state.round=await call('admin','createRound',[{name:'LSNU联调验证轮次（非正式）',academicYear:'2026—2027'}],admin);save()}
  return
 }
 if(process.argv.includes('--book')){
  if(!state.round||state.students.some(s=>!s.session))throw Object.assign(new Error(),{code:'PREPARE_FIRST'})
  if(!state.slot){
   const start=Math.ceil((Date.now()+90000)/60000)*60000,end=start+3600000,sh=t=>new Date(t+8*3600000).toISOString()
   state.startAt=start
   state.slot=await call('admin','saveSession',[{roundId:state.round.id,title:'LSNU联调场次（非正式）',location:'联调验证专用地点',date:sh(start).slice(0,10),startTime:sh(start).slice(11,16),endTime:sh(end).slice(11,16),bookingDeadline:new Date(start-1000).toISOString(),cancelUntil:new Date(start-1000).toISOString(),capacity:2,state:'open'}],admin);save()
  }
  for(const s of state.students){
   if(!s.booking){s.requestId=s.requestId||crypto.randomUUID();save();s.booking=await call('appointment','createBooking',[{slotId:state.slot.id,requestId:s.requestId}],s.session.accessToken);assert.equal(s.booking.status,'reserved');save()}
  }
  record('two_student_bookings')
  const first=state.students[0]
  const replay=await call('appointment','createBooking',[{slotId:state.slot.id,requestId:first.requestId}],first.session.accessToken)
  assert.equal(replay.id,first.booking.id);assert.equal(replay.credential,first.booking.credential);record('booking_request_id_replay')
  await denied('appointment','getBooking',[state.students[1].booking.id],first.session.accessToken,['NOT_FOUND']);record('student_booking_ownership_isolation')
  console.log(JSON.stringify({checkinAvailableAt:new Date(state.startAt).toISOString(),waitMs:Math.max(0,state.startAt-Date.now())}));return
 }
 if(process.argv.includes('--results')){
  if(!state.batch){
   const csv='学号,姓名,性别,年级,身高,体重,肺活量,50米跑,坐位体前屈,立定跳远,力量,耐力跑\n'+state.students.map(s=>`${s.no},${s.name},男,1,172,62,3800,7.8,12,230,12,245`).join('\n')
   const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10)
   const preview=await call('admin','previewImport',[csv,{name:'LSNU联调成绩（非正式）',academicYear:'2026—2027',date:today}],admin)
   assert.equal(preview.valid,2);assert.equal(preview.invalid,0)
   state.batch=await call('admin','confirmImport',[preview.token],admin);save()
  }
  if(!state.batch.published){
   const reports=await call('fitness','getReports',[],state.students[0].session.accessToken)
   assert(!reports.some(r=>r.batch==='LSNU联调成绩（非正式）'));record('unpublished_results_hidden')
   state.batch=await call('admin','setPublished',[state.batch.id,true,state.batch.version],admin);save()
  }
  for(const s of state.students){
   const reports=await call('fitness','getReports',[],s.session.accessToken)
   const own=reports.filter(r=>r.batch==='LSNU联调成绩（非正式）');assert.equal(own.length,1);assert.equal(typeof own[0].totalScore,'number');s.report=own[0];save()
  }
  await denied('fitness','getReport',[state.students[1].report.id],state.students[0].session.accessToken,['NOT_FOUND']);record('published_results_visible_and_ownership_isolated');return
 }
 if(process.argv.includes('--checkin')){
  if(Date.now()<state.startAt){console.log(JSON.stringify({waitingForCheckin:true,waitMs:state.startAt-Date.now()}));return}
  for(const s of state.students){
   const found=await call('checkin','findCredential',[s.booking.credential],admin);assert.equal(found.id,s.booking.id)
   const checked=await call('checkin','changeBooking',[s.booking.id,'checkin',1],admin);assert.equal(checked.status,'checked_in');s.checkedIn=true;save()
   const studentView=await call('appointment','getBooking',[s.booking.id],s.session.accessToken);assert.equal(studentView.status,'checked_in')
  }
  record('credential_lookup_and_checkin_visible_to_students');return
 }
 console.log(JSON.stringify({marker:state.marker,students:state.students.map(s=>({username:s.username,studentNo:s.no,provisioned:!!s.provisioned,booked:!!s.booking,checkedIn:!!s.checkedIn})),checks:state.checks,waitMs:Math.max(0,(state.startAt||0)-Date.now())}))
}
main().catch(e=>{console.error(JSON.stringify({success:false,phase,code:typeof e.code==='string'&&/^[A-Za-z0-9_.-]{1,100}$/.test(e.code)?e.code:e.name||'BUSINESS_DEMO_FAILED',httpStatus:e.httpStatus,contentType:e.contentType}));process.exitCode=1})
