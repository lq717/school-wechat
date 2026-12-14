// Local UI verification only. Synthetic responses never enter production services.
const { chromium, expect } = require('../../admin-web/node_modules/@playwright/test')
async function main() {
 const browser = await chromium.launch({headless:false,executablePath:'C:/Users/桂林/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'})
 const page = await browser.newPage({viewport:{width:1440,height:1000}})
 const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='warning'&&message.text().includes('Failed to resolve'))errors.push(message.text())})
 await page.addInitScript(()=>sessionStorage.setItem('fitness-cloudbase-session-v1',JSON.stringify({accessToken:'ui-test-only',refreshToken:'ui-test-only',expiresAt:Date.now()+3600000})))
 let mode='rows'
 let application={id:'ui-exempt-1',studentId:'ui-student',studentNo:'2026001001',studentName:'陈同学',college:'计算机学院',className:'计算机科学 2601 班',roundId:'ui-round',roundName:'2026 年秋季体测',academicYear:'2026—2027',reasonCode:'injury',reasonText:'因运动损伤申请本轮体测免测，已提供医院诊断证明。',status:'pending',statusText:'待审核',reviewReason:'',reviewerName:'',reviewedAt:null,submittedAt:'2026-12-01 09:30',version:1,attachments:[{id:'ui-file-1',fileName:'医院诊断证明.pdf',mime:'application/pdf',sizeBytes:168000,kind:'pdf',url:'https://example.invalid/test-only.pdf'}]}
 const records=[
 {...application},
 {...application,id:'ui-exempt-2',studentNo:'2026001002',studentName:'李同学',college:'外国语学院',className:'英语 2602 班',reasonText:'术后恢复期间暂不宜进行剧烈运动，申请本轮体测免测。'},
 {...application,id:'ui-exempt-3',studentNo:'2026001003',studentName:'王同学',college:'经济管理学院',className:'工商管理 2601 班',reasonText:'踝关节受伤，附就诊记录及医生建议。'},
 {...application,id:'ui-exempt-4',studentNo:'2026001004',studentName:'周同学',status:'approved',statusText:'已通过',reviewReason:'材料完整，经核实符合免测条件。',reviewerName:'体测管理员',reviewedAt:'2026-12-01 10:30'},
 {...application,id:'ui-exempt-5',studentNo:'2026001005',studentName:'刘同学',status:'rejected',statusText:'已驳回',reviewReason:'诊断证明日期不清晰，请补充清晰材料后重新提交。',reviewerName:'体测管理员',reviewedAt:'2026-12-01 11:00'}
 ]
 await page.route('http://127.0.0.1:59998/**',async route=>{
  const {action,args}=route.request().postDataJSON();let data
  if(action==='getSession')data={roles:['administrator'],access:{level:'school',college:null,permissions:[]}}
  else if(action==='getExemptionPage'){
   if(mode==='error')return route.fulfill({json:{success:false,error:{code:'UNKNOWN_ACTION',message:'未知管理操作'}}})
   const items=records.filter(r=>(args[0].status==='all'||args[0].status===r.status)&&(!args[0].search||[r.studentName,r.studentNo,r.college].some(v=>v.includes(args[0].search))))
   data={items,total:items.length,page:1,pageSize:20,pendingTotal:records.filter(r=>r.status==='pending').length}
  }else if(action==='getExemptionDetail')data=records.find(r=>r.id===args[0])
  else if(action==='reviewExemption'){const r=records.find(r=>r.id===args[0].id);Object.assign(r,{status:args[0].approve?'approved':'rejected',statusText:args[0].approve?'已通过':'已驳回',reviewReason:args[0].reason,reviewerName:'体测管理员',reviewedAt:'2026-12-01 12:00',version:r.version+1});data=r}
  else throw new Error('Unexpected test action '+action)
  await route.fulfill({json:{success:true,data}})
 })
 await page.goto('http://127.0.0.1:5229/#exemptions')
 console.log('预览已打开：5 条申请，可切换状态、搜索和查看材料；仅浏览器内存数据。');await new Promise(resolve=>browser.on('disconnected',resolve))
}
main().catch(error=>{console.error(error.message);process.exit(1)})
