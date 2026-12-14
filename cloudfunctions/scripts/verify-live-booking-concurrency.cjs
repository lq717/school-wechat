// 小规模真实接口并发正确性检查；独立非正式数据，不是压测。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {load,protect,call}=require('./business-admin.cjs')
const stateFile=path.resolve(__dirname,'../.env.live-concurrency.local'),reportFile=path.resolve(__dirname,'../../docs/live-booking-concurrency-result-2026-11-28.json')
let state,phase='local_state'
function save(){fs.writeFileSync(stateFile,JSON.stringify({protectedState:protect(JSON.stringify(state))})+'\n')}
function key(name){if(!state.requests[name]){state.requests[name]=crypto.randomUUID();save()}return state.requests[name]}
function report(){fs.writeFileSync(reportFile,JSON.stringify({marker:state.marker,testedAt:new Date().toISOString(),maximumParallelRequests:2,checks:state.checks,finished:!!state.finished,testSessionsClosed:!!state.testSessionsClosed,stressTest:false,defaultConcurrencyQuotaUnchanged:true},null,2)+'\n')}
function passed(name,details={}){if(!state.checks.some(x=>x.name===name))state.checks.push({name,...details});save();report();console.log(JSON.stringify({passed:true,check:name,...details}))}
async function paired(work){const t=Date.now(),r=await Promise.allSettled(work.map(f=>f()));return{r,elapsedMs:Date.now()-t}}
async function denied(work,code){try{await work();assert.fail('Expected business rejection')}catch(e){assert.equal(e.code,code)}}
async function main(){
 state=fs.existsSync(stateFile)?JSON.parse(protect(JSON.parse(fs.readFileSync(stateFile,'utf8')).protectedState,true)):{marker:'LSNU-CONCURRENCY-20261128',requests:{},checks:[],students:[3,4].map(n=>({no:'99990000000'+n,name:'并发联调学生'+n,username:'lsnu_concurrent0'+n,password:'Aa1!'+crypto.randomBytes(10).toString('hex')}))}
 assert.equal(state.marker,'LSNU-CONCURRENCY-20261128');save()
 if(process.argv.includes('--close-test-sessions')){
  assert(state.finished,'Only close after completed verification')
  phase='close_dedicated_test_sessions';const account=load(),admin=await call('auth','login',[account.username,protect(account.protectedPassword,true)])
  for(const name of ['名额','学生互斥'])for(const slot of state[name].slots){
   const current=await call('admin','getSession',[slot.id],admin.accessToken)
   assert(current.title.startsWith('LSNU并发')&&current.roundId===state[name].round.id,'Unexpected session ownership')
   if(current.state!=='closed'){const closed=await call('admin','setSessionState',[current.id,'closed',current.version],admin.accessToken);assert.equal(closed.state,'closed')}
  }
  state.testSessionsClosed=true;save();report();console.log(JSON.stringify({dedicatedTestSessionsClosed:4,recordsDeleted:0}));return
 }
 if(state.finished||process.argv.includes('--summary')){report();console.log(JSON.stringify({finished:!!state.finished,checks:state.checks}));return}
 // 提前持久化请求号；并发发起期间不执行同步 DPAPI，避免把请求人为串行化。
 for(const name of ['last-seat-0','last-seat-1','loser-second-slot','full-reschedule','parallel-cancel','move-to-released','winner-rebook','swap-loser','swap-winner','same-student-0','same-student-1'])if(!state.requests[name])state.requests[name]=crypto.randomUUID()
 save()
 phase='admin_login';const account=load(),admin=await call('auth','login',[account.username,protect(account.protectedPassword,true)]);assert(admin.roles.includes('administrator'))
 phase='isolated_students';let roster=await call('admin','getStudents',[],admin.accessToken)
 if(!state.rosterImported){assert(!roster.some(p=>state.students.some(s=>s.no===p.studentNo)),'Dedicated test student collision');const csv='学号,姓名,性别,年级,学院,班级\n'+state.students.map(s=>`${s.no},${s.name},男,1,并发联调（非正式）,并发联调专用班`).join('\n');assert.equal(await call('admin','importStudents',[csv],admin.accessToken),2);state.rosterImported=true;save();roster=await call('admin','getStudents',[],admin.accessToken)}
 for(const s of state.students){s.id=roster.find(p=>p.studentNo===s.no&&p.name===s.name)?.id;assert(s.id);if(!s.provisioned){await call('auth','provisionAccount',[{username:s.username,password:s.password,studentId:s.id}],admin.accessToken);s.provisioned=true;save()}s.session=await call('auth','login',[s.username,s.password]);assert.equal(s.session.student.id,s.id);assert.deepEqual(s.session.roles,[]);save()}
 async function setup(name){
  if(!state[name]){state[name]={};save()};const group=state[name]
  if(!group.round){group.round=await call('admin','createRound',[{name:'LSNU并发'+name+'（非正式）',academicYear:'2026—2027'}],admin.accessToken);save()}
  if(!group.slots)group.slots=[]
  while(group.slots.length<2){
   // 明天上海时间14点，避免测试过程跨预约截止边界。
   const day=new Date(Date.now()+32*3600000).toISOString().slice(0,10),n=group.slots.length
   group.slots.push(await call('admin','saveSession',[{roundId:group.round.id,title:'LSNU并发'+name+String(n+1)+'（非正式）',location:'并发联调专用地点',date:day,startTime:n?'15:00':'14:00',endTime:n?'15:30':'14:30',bookingDeadline:day+'T13:00:00+08:00',cancelUntil:day+'T13:00:00+08:00',capacity:1,state:'open'}],admin.accessToken));save()
  }
  return group
 }
 const race=await setup('名额'),[a,b]=race.slots
 const studentCall=(index,action,args)=>call('appointment',action,args,state.students[index].session.accessToken)
 const create=(index,slot,name)=>studentCall(index,'createBooking',[{slotId:slot.id,requestId:key(name)}])
 const checkSlots=async(occupiedA,occupiedB)=>{const rows=await Promise.all([a,b].map(s=>call('admin','getSession',[s.id],admin.accessToken)));assert.deepEqual(rows.map(s=>s.booked),[occupiedA,occupiedB]);const studentSlots=await Promise.all([a,b].map(s=>studentCall(0,'getSlot',[s.id])));assert.deepEqual(studentSlots.map(s=>s.remaining),[1-occupiedA,1-occupiedB])}
 phase='last_seat_race'
 if(!state.winner){const {r,elapsedMs}=await paired([()=>create(0,a,'last-seat-0'),()=>create(1,a,'last-seat-1')]);assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(r.filter(x=>x.status==='rejected'&&x.reason.code==='SESSION_FULL').length,1);const i=r.findIndex(x=>x.status==='fulfilled');state.winner={index:i,booking:r[i].value};state.loserIndex=1-i;save();await checkSlots(1,0);passed('last_seat_one_success_one_full',{elapsedMs})}
 if(!state.checks.some(x=>x.name==='last_seat_one_success_one_full')){await checkSlots(1,0);passed('last_seat_one_success_one_full',{reconciledAfterReadOnlyCheck:true})}
 const winner=state.winner,loser=state.loserIndex
 phase='parallel_request_replay'
 if(!state.replayed){const{r,elapsedMs}=await paired([()=>create(winner.index,a,'last-seat-'+winner.index),()=>create(winner.index,a,'last-seat-'+winner.index)]);assert(r.every(x=>x.status==='fulfilled'&&x.value.id===winner.booking.id&&x.value.credential===winner.booking.credential));await checkSlots(1,0);state.replayed=true;passed('parallel_same_request_returns_same_booking_and_credential',{elapsedMs})}
 phase='idempotency_fingerprint'
 if(!state.fingerprintChecked){await denied(()=>create(winner.index,b,'last-seat-'+winner.index),'IDEMPOTENCY_CONFLICT');state.fingerprintChecked=true;passed('same_request_different_payload_rejected')}
 phase='failed_reschedule_rollback'
 if(!state.loserBooking){state.loserBooking=await create(loser,b,'loser-second-slot');save()}
 if(!state.rollbackChecked){await denied(()=>studentCall(winner.index,'rescheduleBooking',[{bookingId:winner.booking.id,slotId:b.id,requestId:key('full-reschedule')}]),'SESSION_FULL');const original=await studentCall(winner.index,'getBooking',[winner.booking.id]);assert.equal(original.slotId,a.id);assert.equal(original.status,'reserved');await checkSlots(1,1);state.rollbackChecked=true;passed('full_target_reschedule_preserves_original_and_capacity')}
 phase='parallel_cancel'
 if(!state.cancelled){const cancel=()=>studentCall(winner.index,'cancelBooking',[winner.booking.id,{requestId:key('parallel-cancel')}]);const{r,elapsedMs}=await paired([cancel,cancel]);assert(r.every(x=>x.status==='fulfilled'&&x.value.id===winner.booking.id&&x.value.status==='cancelled'));await checkSlots(0,1);state.cancelled=true;passed('parallel_cancel_releases_exactly_one_seat',{elapsedMs})}
 phase='reschedule_reuses_released_seat'
 if(!state.moved){const moved=await studentCall(loser,'rescheduleBooking',[{bookingId:state.loserBooking.id,slotId:a.id,requestId:key('move-to-released')}]);assert.equal(moved.id,state.loserBooking.id);assert.equal(moved.slotId,a.id);await checkSlots(1,0);state.moved=moved;passed('reschedule_moves_booking_and_releases_original_seat')}
 phase='bidirectional_full_reschedule'
 if(!state.rebooked){state.rebooked=await create(winner.index,b,'winner-rebook');save()}
 if(!state.swapChecked){const{r,elapsedMs}=await paired([()=>studentCall(loser,'rescheduleBooking',[{bookingId:state.moved.id,slotId:b.id,requestId:key('swap-loser')}]),()=>studentCall(winner.index,'rescheduleBooking',[{bookingId:state.rebooked.id,slotId:a.id,requestId:key('swap-winner')}])]);assert(r.every(x=>x.status==='rejected'&&x.reason.code==='SESSION_FULL'));await checkSlots(1,1);state.swapChecked=true;passed('bidirectional_full_reschedules_rejected_without_capacity_change',{elapsedMs})}
 phase='same_student_two_sessions'
 const duplicate=await setup('学生互斥')
 if(!state.studentRaceChecked){const{r,elapsedMs}=await paired(duplicate.slots.map((s,i)=>()=>create(0,s,'same-student-'+i)));assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(r.filter(x=>x.status==='rejected'&&x.reason.code==='DUPLICATE_BOOKING').length,1);const bookings=await studentCall(0,'getBookings',[]);assert.equal(bookings.filter(x=>duplicate.slots.some(s=>s.id===x.slotId)&&x.status==='reserved').length,1);const sessions=await Promise.all(duplicate.slots.map(s=>call('admin','getSession',[s.id],admin.accessToken)));assert.equal(sessions.reduce((n,s)=>n+s.booked,0),1);state.studentRaceChecked=true;passed('same_student_concurrent_sessions_one_active_booking',{elapsedMs})}
 state.finished=true;save();report();console.log(JSON.stringify({finished:true,checks:state.checks.length,maximumParallelRequests:2}))
}
main().catch(e=>{try{if(state)save();report()}catch{}console.error(JSON.stringify({passed:false,phase,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:e.name||'LIVE_CONCURRENCY_FAILED',httpStatus:e.httpStatus}));process.exitCode=1})
