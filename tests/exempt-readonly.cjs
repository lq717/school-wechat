const assert = require('node:assert/strict')
exports.run = async () => {
  const {exemptService} = require('../miniprogram/services/exempt.service.ts')
  const {identityService} = require('../miniprogram/services/identity.service.ts')
  const original = {...exemptService}, student = identityService.getStudent, oldWx = global.wx
  let definition, writes = 0
  global.Component = value => { definition = value }
  require('../miniprogram/pages/exempt-application/exempt-application.ts')
  delete global.Component
  const page = {data:JSON.parse(JSON.stringify(definition.data)),setData(value){Object.assign(this.data,value)}}
  for(const [key,method] of Object.entries(definition.methods)) page[key] = method.bind(page)
  global.wx = {...oldWx,getStorageSync:()=>({id:'view',username:'student',expiresAt:Date.now()+10000})}
  try {
    identityService.getStudent = async()=>({id:'student'})
    exemptService.getExemptRounds = async()=>{throw new Error('代入查看为只读模式，请退出代入后操作')}
    exemptService.getMyExemptions = async()=>[]
    exemptService.submitExemption = async()=>{writes++}
    exemptService.withdrawExemption = async()=>{writes++}
    await page.refresh()
    assert.equal(page.data.error,'');assert.equal(page.data.readOnly,true);assert(page.data.readNotice)
    await page.submit();await page.withdraw({currentTarget:{dataset:{id:'id',version:1}}});await page.pickImage();await page.pickPdf()
    assert.equal(writes,0)
    exemptService.getExemptRounds = async()=>[{roundId:'round',roundName:'体测',academicYear:'2026',sequence:1}]
    await page.refresh();assert.equal(page.data.rounds.length,1);assert.equal(page.data.readNotice,'')
    console.log('PASS 免测代入：读取被拒时保留页面、正常读取、禁止上传提交撤回')
  } finally {Object.assign(exemptService,original);identityService.getStudent=student;global.wx=oldWx}
}
