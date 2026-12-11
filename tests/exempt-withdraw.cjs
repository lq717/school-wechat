const assert=require('node:assert/strict')
exports.run=async()=>{
 const {exemptService}=require('../miniprogram/services/exempt.service.ts')
 const original=exemptService.withdrawExemption,oldWx=global.wx
 let definition,writes=0,refreshes=0
 const file=require.resolve('../miniprogram/pages/exempt-application/exempt-application.ts')
 delete require.cache[file];global.Component=value=>definition=value;require(file);delete global.Component
 global.wx={...oldWx,getStorageSync:()=>'',showToast(){}}
 function page(){const p={data:structuredClone(definition.data),setData(v){Object.assign(this.data,v)}};for(const [key,fn]of Object.entries(definition.methods))p[key]=fn.bind(p);p.data.loading=false;p.data.applications=[{id:'a',version:1,status:'pending',roundName:'冬季体测',academicYear:'2026—2027'}];p.refresh=async()=>{refreshes++};return p}
 const event={currentTarget:{dataset:{id:'a'}}}
 try{
  exemptService.withdrawExemption=async input=>{writes++;assert.deepEqual(input,{id:'a',version:1})}
  let p=page();p.withdraw(event);assert.equal(p.data.withdrawDialog,true);assert.equal(writes,0)
  p.closeWithdraw();await p.confirmWithdraw();assert.equal(writes,0,'cancel must not send request')
  p.withdraw(event);await p.confirmWithdraw();assert.equal(writes,1);assert.equal(p.data.withdrawDialog,false);assert.equal(refreshes,1)
  let finish;exemptService.withdrawExemption=()=>{writes++;return new Promise(r=>finish=r)}
  p=page();p.withdraw(event);const pending=p.confirmWithdraw();await p.confirmWithdraw();p.closeWithdraw();assert.equal(writes,2);assert.equal(p.data.withdrawDialog,true)
  finish();await pending;assert.equal(p.data.withdrawing,false)
  p=page();p.withdraw(event);p.data.applications[0].status='approved';await p.confirmWithdraw();assert.equal(writes,2);assert.equal(p.data.withdrawDialog,false)
  p=page();p.withdraw(event);p.data.applications[0].version=2;await p.confirmWithdraw();assert.equal(writes,2)
  p=page();p.withdraw(event);p.data.readOnly=true;await p.confirmWithdraw();assert.equal(writes,2)
  p=page();p.data.applications[0].status='withdrawn';p.withdraw(event);assert.equal(p.data.withdrawDialog,false)
  exemptService.withdrawExemption=async()=>{throw Error('网络错误')}
  p=page();p.withdraw(event);await p.confirmWithdraw();assert.equal(p.data.withdrawing,false);assert.equal(p.data.withdrawDialog,true,'failure keeps retry/cancel available')
  exemptService.withdrawExemption=()=>new Promise(r=>finish=r)
  p=page();p.withdraw(event);const late=p.confirmWithdraw();p.onUnload();const before=JSON.stringify(p.data),count=refreshes;finish();await late;assert.equal(JSON.stringify(p.data),before);assert.equal(refreshes,count)
  console.log('PASS 免测撤回：二次确认、取消、防重、状态与版本变化、只读、失败恢复及离页隔离')
 }finally{exemptService.withdrawExemption=original;global.wx=oldWx}
}
