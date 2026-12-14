// Explicit local-only acceptance data. Writes through authenticated local APIs.
const base='http://127.0.0.1:5200'
const {randomUUID}=require('node:crypto')
async function seed(){
 const health=await(await fetch(base)).json()
 if(!health.localDevelopment)throw Error('Only the local fixture backend is allowed')
 const call=async(group,action,args=[],token)=>{
  const result=await(await fetch(base+'/'+group,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,args,accessToken:token})})).json()
  if(!result.success)throw Error(action+': '+result.error?.message)
  return result.data
 }
 const login=async(name)=>(await call('auth','login',[name,'123456'])).accessToken
 const tokens={};for(const name of ['student','teacher','admin','super'])tokens[name]=await login(name)
 const admin=tokens.admin
 async function pages(group,action,query,token){const rows=[];for(let page=1;;page++){const r=await call(group,action,[{...query,page,pageSize:20}],token);rows.push(...r.items);if(rows.length>=r.total||!r.items.length)return rows}}
 let students=await pages('admin','getStudentPage',{},admin)
 const main=await call('auth','getStudent',[],tokens.student)
 const classmates=students.filter(s=>s.id!==main.id&&s.college===main.college&&s.className===main.className&&s.sex===main.sex&&s.collegeYear===main.collegeYear)
 if(classmates.length<6){
  const names=['林晨','许航','方远','程安','苏扬','陆星']
  const additions=names.slice(0,6-classmates.length).map((name,i)=>['202600900'+(i+1),name,main.sex==='male'?'男':'女',main.collegeYear,main.college,main.className].join(','))
  await call('admin','importStudents',[['学号,姓名,性别,年级,学院,班级',...additions].join('\n')],admin)
  students=await pages('admin','getStudentPage',{},admin)
 }
 const now=new Date(),today=new Date(now.getTime()+8*3600000).toISOString().slice(0,10)
 const day=(n)=>new Date(Date.parse(today+'T12:00:00+08:00')+n*86400000).toISOString().slice(0,10)
 const year=Number(today.slice(0,4))-(Number(today.slice(5,7))<9?1:0),academicYear=year+'—'+(year+1)
 let rounds=await call('admin','getRounds',[],admin)
 async function round(name,yr=academicYear){let r=rounds.find(r=>r.name===name&&r.academicYear===yr);if(!r){r=await call('admin','createRound',[{name,academicYear:yr,sequence:1}],admin);rounds.push(r)}return r}
 const batches=await pages('admin','getResultBatchPage',{},admin)
 const header='学号,姓名,性别,年级,身高,体重,肺活量,50米跑,坐位体前屈,立定跳远,力量,耐力跑'
 for(const ago of [2,1,0]){
  const reportYear=year-ago,name=reportYear+'学年 · '+(ago?'秋季':'冬季')+'体测成绩'
  if(batches.some(b=>b.name===name&&b.published))continue
  const cohort=students.filter(s=>s.collegeYear>ago)
  const yr=reportYear+'—'+(reportYear+1),r=await round(reportYear+'学年 · 常规体测',yr)
  const csv=[header,...cohort.map((s,index)=>{
   const female=s.sex==='female',variation=index%9
   const values=female?[162,52,2600+variation*120,9.1+ago*0.1,13+variation,174+variation*2,30+variation,245+ago*7-variation*2]:[172,62,3500+variation*160,7.6+ago*0.1,13+variation,220+variation*3,8+variation,250+ago*7-variation*2]
   return [s.studentNo,s.name,female?'女':'男',s.collegeYear-ago,...values.map(v=>Math.round(v*10)/10)].join(',')
  })].join('\n')
  const preview=await call('admin','previewImport',[csv,{roundId:r.id,name,academicYear:yr,date:ago?reportYear+'-11-20':today}],admin)
  if(preview.invalid)throw Error('Invalid fixture import: '+JSON.stringify(preview.rows.filter(r=>r.errors.length).map(r=>r.errors).slice(0,2)))
  const batch=await call('admin','confirmImport',[preview.token],admin)
  await call('admin','setPublished',[batch.id,true,batch.version],admin)
 }
 const contact=await call('auth','getAdminContact',[],tokens.student)
 if(!contact.name)await call('admin','setAdminContact',[{name:'体育教学服务中心',phone:'',wechat:'',email:'sports@example.com',office:'体育馆一楼 · 体测服务窗口',hours:'工作日 08:30—12:00、14:00—17:30'}],admin)
 // Existing notifications remain intact. Add a dated business notice only once.
 const notices=await pages('auth','getNotificationPage',{},admin)
 const title=academicYear+'学年体测预约与到场须知'
 if(!notices.some(n=>n.title===title)){
  const n=await call('auth','saveNotification',[{title,body:'请提前预约入场时段，携带学生证按时到场。成绩发布后可查看单项得分和数据分析。因身体原因无法参加的同学，请在通知规定的申请期内提交免测材料。',category:'arrangement',audience:'students',collegeIds:[]}],admin)
  await call('auth','publishNotification',[{id:n.id,version:n.version}],admin)
 }
 let eventRound=await round('冬季体测 · 预约与签到')
 let sessions=await pages('admin','getSessionPage',{},admin)
 const upcoming=await round('冬季体测 · 自主预约')
 for(const [offset,period,state] of [[1,'上午','open'],[1,'下午','open'],[2,'上午','paused'],[3,'下午','open']]){
  const date=day(offset),title='冬季体测 · '+period
  if(sessions.some(s=>s.roundId===upcoming.id&&s.date===date&&s.title===title))continue
  const session=await call('admin','saveSession',[{roundId:upcoming.id,title,location:'校本部体育馆 · 体测中心',date,startTime:period==='上午'?'09:00':'14:00',endTime:period==='上午'?'11:00':'16:00',bookingDeadline:date+'T08:00',cancelUntil:date+'T08:00',capacity:40,state}],admin)
  sessions.push(session)
 }
 // A genuine upcoming session becomes eligible for check-in after three minutes.
 let live=sessions.find(s=>s.roundId===eventRound.id&&s.date===today&&Date.parse(s.date+'T'+s.endTime+':00+08:00')>Date.now()+10*60000)
 if(!live){
  const start=new Date(Math.ceil((Date.now()+180000)/60000)*60000+8*3600000),date=start.toISOString().slice(0,10),time=start.toISOString().slice(11,16)
  const end=new Date(start.getTime()+90*60000)
  if(sessions.some(s=>s.roundId===eventRound.id))eventRound=await round('冬季体测 · 现场签到 · '+date+' '+time)
  if(end.toISOString().slice(0,10)!==date)throw Error('Run the fixture before late evening to prepare today’s check-in')
  live=await call('admin','saveSession',[{roundId:eventRound.id,title:'冬季体测 · 现场签到',location:'校本部体育馆 · 东门',date,startTime:time,endTime:end.toISOString().slice(11,16),bookingDeadline:date+'T'+time,cancelUntil:date+'T'+time,capacity:40,state:'open'}],admin)
 }
 if(Date.parse(live.date+'T'+live.startTime+':00+08:00')>Date.now()){
  for(const s of [main,...students.filter(s=>s.id!==main.id&&s.studentNo!=='2026001002'&&!s.studentNo.startsWith('20260090')).slice(0,7)]){
   const token=s.id===main.id?tokens.student:await login(s.studentNo)
   const bookings=await call('appointment','getBookings',[],token)
   if(!bookings.some(b=>b.roundName===eventRound.name&&b.status==='reserved')){
    await call('appointment','createBooking',[{slotId:live.id,requestId:'acceptance-'+randomUUID()}],token)
   }
  }
 }
 const fullTitle='冬季体测 · 限额场次'
 let full=sessions.find(s=>s.roundId===upcoming.id&&s.title===fullTitle&&s.date===day(1))
 if(!full)full=await call('admin','saveSession',[{roundId:upcoming.id,title:fullTitle,location:'校本部体育馆 · 体测中心',date:day(1),startTime:'15:00',endTime:'16:00',bookingDeadline:day(1)+'T14:00',cancelUntil:day(1)+'T14:00',capacity:1,state:'open'}],admin)
 if(!full.booked){const token=await login('2026001004');await call('appointment','createBooking',[{slotId:full.id,requestId:'acceptance-full-'+randomUUID()}],token)}
 // One separate pending application, without touching existing withdrawn records.
 const er=await round('冬季体测 · 免测申请')
 const current=(await call('admin','getRounds',[],admin)).find(r=>r.id===er.id)
 if(!current.opens||Date.parse(current.closes)<Date.now())await call('admin','setExemptWindow',[{id:er.id,version:current.windowVersion,opens:new Date(Date.now()-86400000).toISOString(),closes:new Date(Date.now()+7*86400000).toISOString(),reviewUntil:new Date(Date.now()+9*86400000).toISOString()}],admin)
 const applications=await call('appointment','getMyExemptions',[],tokens.student)
 if(!applications.some(a=>a.roundId===er.id))await call('appointment','submitExemption',[{roundId:er.id,reasonCode:'injury',reasonText:'因身体原因无法参加本轮体测，提交就诊证明申请免测。',attachments:[{fileId:'exempt/'+main.id+'/acceptance-proof.pdf',fileName:'医院诊断证明.pdf',mime:'application/pdf',sizeBytes:168000}]}],tokens.student)
 const reports=await call('fitness','getReportPage',[{page:1,pageSize:20}],tokens.student)
 const comparisons=await call('fitness','getMyComparison',[reports.items[0].id,'class',1],tokens.student)
 const result={accounts:['student','teacher','admin','super','2026001002','2026001003'],studentReports:reports.total,classSamples:comparisons.sampleSize,
  messages:(await call('auth','getMessagePage',[{page:1,pageSize:20}],tokens.student)).total,
  exemptions:(await call('appointment','getMyExemptions',[],tokens.student)).map(a=>a.status),checkin:{date:live.date,start:live.startTime,end:live.endTime,bookingsAddedOrPresent:(await call('admin','getBookingPage',[{page:1,pageSize:20,sessionId:live.id}],admin)).total},
  cloudCalls:0,limitations:['附件文件名为本地样例，真实云存储上传仍需单独联调','联系电话与微信未虚构；邮箱使用 example.com 保留域名','真实模型连通和实际定时建议不作为此本地样例的验收结果']}
 require('node:fs').writeFileSync('.local-tools/acceptance-summary.json',JSON.stringify(result,null,2))
 console.log(JSON.stringify(result))
 return result
}
exports.seed=seed
if(require.main===module)seed().catch(e=>{console.error(e.message);process.exitCode=1})
