// Local UI verification only. Synthetic responses never enter production services.
const { chromium, expect } = require('../../admin-web/node_modules/@playwright/test')
async function main() {
 const browser = await chromium.launch({executablePath:'C:/Users/桂林/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'})
 const page = await browser.newPage({viewport:{width:1440,height:1000}})
 const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='warning'&&message.text().includes('Failed to resolve'))errors.push(message.text())})
 await page.addInitScript(()=>sessionStorage.setItem('fitness-cloudbase-session-v1',JSON.stringify({accessToken:'ui-test-only',refreshToken:'ui-test-only',expiresAt:Date.now()+3600000})))
 let mode='rows'
 let application={id:'ui-exempt-1',studentId:'ui-student',studentNo:'2026001001',studentName:'陈同学',college:'计算机学院',className:'计算机科学 2601 班',roundId:'ui-round',roundName:'2026 年秋季体测',academicYear:'2026—2027',reasonCode:'injury',reasonText:'因运动损伤申请本轮体测免测，已提供医院诊断证明。',status:'pending',statusText:'待审核',reviewReason:'',reviewerName:'',reviewedAt:null,submittedAt:'2026-12-01 09:30',version:1,attachments:[{id:'ui-file-1',fileName:'医院诊断证明.pdf',mime:'application/pdf',sizeBytes:168000,kind:'pdf',url:'https://example.invalid/test-only.pdf'}]}
 await page.route('http://127.0.0.1:5200/**',async route=>{
  const {action,args}=route.request().postDataJSON();let data
  if(action==='getSession')data={roles:['administrator'],access:{level:'school',college:null,permissions:[]}}
  else if(action==='getExemptionPage'){
   if(mode==='error')return route.fulfill({json:{success:false,error:{code:'UNKNOWN_ACTION',message:'未知管理操作'}}})
   const match=mode!=='empty'&&(args[0].status==='all'||args[0].status===application.status)&&(!args[0].search||application.studentName.includes(args[0].search))
   data={items:match?[application]:[],total:match?1:0,page:args[0].page,pageSize:20,pendingTotal:application.status==='pending'?1:0}
  }else if(action==='getExemptionDetail')data=application
  else if(action==='reviewExemption'){application={...application,status:args[0].approve?'approved':'rejected',statusText:args[0].approve?'已通过':'已驳回',reviewReason:args[0].reason,reviewerName:'测试审核员',reviewedAt:'2026-12-01 10:30',version:2};data=application}
  else throw new Error('Unexpected test action '+action)
  await route.fulfill({json:{success:true,data}})
 })
 await page.goto('http://127.0.0.1:5173/#exemptions')
 await expect(page.getByRole('heading',{name:'免测审核',exact:true})).toBeVisible()
 await expect(page.getByRole('row').filter({hasText:'陈同学'})).toBeVisible()
 await page.mouse.move(0,0);await page.waitForTimeout(350);await page.screenshot({path:'.reference/exemption-list.png'})
 await page.getByRole('button',{name:'查看材料',exact:true}).click()
 await expect(page.getByText('医院诊断证明.pdf',{exact:true})).toBeVisible()
 await expect(page.getByRole('button',{name:'预览',exact:true})).toBeVisible()
 const dialog=page.locator('.exemption-detail-dialog');await expect(dialog).toHaveCSS('width','900px')
 await expect.poll(async()=>{const box=await dialog.boundingBox();return Math.abs(box.x-(1440-box.width)/2)}).toBeLessThan(16)
 await page.waitForTimeout(350);await page.screenshot({path:'.reference/exemption-detail.png'})
 await page.getByRole('button',{name:'通过申请',exact:true}).click()
 await page.getByRole('button',{name:'确认通过',exact:true}).click()
 await expect(page.getByText('请填写至少 2 个字的审核结论说明',{exact:true})).toBeVisible()
 await page.waitForTimeout(350);await page.screenshot({path:'.reference/exemption-review.png'})
 await page.locator('textarea').fill('材料完整，符合免测条件')
 await page.getByRole('button',{name:'确认通过',exact:true}).click()
 await expect(page.getByText('材料完整，符合免测条件',{exact:true})).toBeVisible()
 await page.locator('.exemption-detail-dialog .t-dialog__close').click()
 await expect(page.locator('.t-table .t-empty:visible')).toHaveCount(1)
 await page.waitForTimeout(350);await page.screenshot({path:'.reference/exemption-empty.png'})
 mode='error';await page.getByRole('button',{name:'刷新',exact:true}).click()
 await expect(page.getByText('未知管理操作',{exact:true})).toBeVisible()
 await expect(page.locator('.t-table .t-empty:visible')).toHaveCount(1)
 await page.waitForTimeout(350);await page.screenshot({path:'.reference/exemption-error.png'})
 mode='rows';application.status='pending';application.statusText='待审核'
 await page.getByRole('button',{name:'重新加载',exact:true}).click()
 await expect(page.getByRole('row').filter({hasText:'陈同学'})).toBeVisible()
 await page.getByRole('button',{name:'切换主题',exact:true}).click()
 await page.waitForTimeout(250);await page.waitForTimeout(350);await page.screenshot({path:'.reference/exemption-dark.png'})
 await page.setViewportSize({width:1024,height:900})
 await page.waitForTimeout(350);await page.screenshot({path:'.reference/exemption-1024.png'})
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth)
 if(overflow)throw new Error('Page overflow at 1024px')
 if(errors.length)throw new Error(errors.join('\n'))
 console.log('PASS: list, single empty state, error/retry, centered material dialog, review validation/submission, dark theme, 1024px layout; no real backend calls')
 await browser.close()
}
main().catch(error=>{console.error(error);process.exit(1)})
