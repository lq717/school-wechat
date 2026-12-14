// Explicit local preview data. Never imported by production code.
const base='http://127.0.0.1:5200'
async function call(group,action,args=[],token=''){
 const response=await fetch(base+'/'+group,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({action,args})})
 const result=await response.json();if(!result.success)throw new Error(action+': '+result.error?.message);return result.data
}
async function main(){
 const ready=await (await fetch(base)).json();if(ready.ready!==true||ready.localDevelopment!==true)throw new Error('Not the local SQL fixture server')
 const login=await call('auth','login',['admin-test','private-test-password']);const token=login.accessToken
 const students=(await call('admin','getStudents',[],token)).filter(s=>s.collegeYear>=1&&s.collegeYear<=3).slice(0,5)
 if(students.length<5)throw new Error('Not enough local fixture students')
 const rounds=await call('admin','getRounds',[],token)
 const name='免测申请预览 · 十二月体测'
 let round=rounds.find(r=>r.name===name)
 if(!round)round=await call('admin','createRound',[{name,academicYear:'2026—2027',sequence:1}],token)
 const existing=await call('admin','getExemptionPage',[{page:1,pageSize:100,status:'all',search:''}],token)
 if(existing.items.some(r=>r.roundId===round.id)){console.log('预览申请已存在，无需重复添加。');return}
 const reasons=['因运动损伤申请免测，需核验就诊证明。','术后恢复期间不宜剧烈运动，申请本轮免测。','踝关节损伤，遵医嘱暂停体育活动。','身体原因申请本轮免测，已提交说明材料。','申请材料需进一步补充。']
 for(const [i,student]of students.entries()){
 const accounts=await call('auth','getAccounts',[{page:1,pageSize:100,kind:'students',search:student.studentNo}],token)
 const account=accounts.items.find(a=>a.studentId===student.id)
 if(!account)throw new Error('本地学生账号缺失：'+student.studentNo)
 const username=account.username,password='123456'
 const session=await call('auth','login',[username,password])
 const application=await call('appointment','submitExemption',[{roundId:round.id,reasonCode:'injury',reasonText:reasons[i],attachments:[{fileId:'exempt/'+student.id+'/local-preview.pdf',fileName:'免测申请说明.pdf',mime:'application/pdf',sizeBytes:168000}]}],session.accessToken)
 if(i>=3)await call('admin','reviewExemption',[{id:application.id,version:application.version,approve:i===3,reason:i===3?'本地预览：申请材料符合免测条件。':'请补充清晰的诊断证明后重新提交。'}],token)
 }
 const result=await call('admin','getExemptionPage',[{page:1,pageSize:100,status:'all',search:''}],token)
 const rows=result.items.filter(r=>r.roundId===round.id)
 console.log(JSON.stringify({localBackend:base,created:rows.length,statuses:rows.map(r=>r.statusText),cloudCalls:0}))
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
