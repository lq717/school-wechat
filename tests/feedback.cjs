const assert=require('node:assert/strict')
exports.run=async()=>{
 const {feedbackService:api}=require('../miniprogram/services/feedback.service.ts'),{identityService}=require('../miniprogram/services/identity.service.ts')
 const saved={...api},identity=identityService.getStudent
 let definition;global.Component=v=>definition=v;require('../miniprogram/pages/feedback/feedback.ts');delete global.Component
 const owner={data:structuredClone(definition.data),setData(v){Object.assign(this.data,v)}};for(const[k,v]of Object.entries(definition.methods))owner[k]=v.bind(owner)
 try{
  identityService.getStudent=async()=>({id:'student',name:'张同学',studentNo:'00123',college:'甲学院',className:'一班'})
  api.quota=async()=>({remaining:2,limit:3,retryAfter:0})
  api.page=async()=>({items:[],total:0})
  let calls=0,firstKey
  api.submit=async input=>{calls++;if(calls===1){firstKey=input.requestId;throw Error('网络中断，请重试')}assert.equal(input.requestId,firstKey);return {id:'feedback-1'}}
  owner.onLoad({});await owner.refresh();assert.equal(owner.data.student.name,'张同学')
  owner.setData({description:'预约场次打开后无法查看，请老师帮助核实。'})
  await owner.submit();assert.equal(owner.data.actionError,'网络中断，请重试');assert.equal(owner.data.description,'预约场次打开后无法查看，请老师帮助核实。')
  await owner.submit();assert.equal(calls,2);assert.equal(owner.data.tab,'mine');assert.equal(owner.data.description,'')
  owner.setData({busy:true});await owner.submit();assert.equal(calls,2)
  console.log('PASS 反馈身份展示、网络失败保留问题及请求号、重试成功与提交防重')
 }finally{Object.assign(api,saved);identityService.getStudent=identity}
}
