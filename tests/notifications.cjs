const assert=require('node:assert/strict')
function page(){let definition;global.Component=v=>definition=v;const file='../miniprogram/pages/messages/messages.ts';delete require.cache[require.resolve(file)];require(file);delete global.Component;const p={data:structuredClone(definition.data),setData(v){Object.assign(this.data,v)}};for(const[k,v]of Object.entries(definition.methods))p[k]=v.bind(p);return p}
exports.run=async()=>{
 const {notificationService:api}=require('../miniprogram/services/notification.service.ts'),saved={...api}
 try{
  let lists=0,details=0,finish
  api.page=async current=>{lists++;return {items:[{id:'notice-a',title:'通知'}],total:41,unread:3}}
  api.detail=async id=>{details++;return {id,title:'通知',body:'体测安排',publishedAt:'2026-12-01T00:00:00Z'}}
  const list=page();list.onLoad({});await list.refresh()
  assert.equal(lists,1);assert.equal(details,0);assert.equal(list.data.unread,3)
  list.next();await Promise.resolve();await Promise.resolve();assert.equal(list.data.page,2);assert.equal(lists,2)
  const detail=page();detail.onLoad({id:'notice-a'});await detail.refresh()
  assert.equal(details,1);assert.equal(lists,2);assert.equal(detail.data.detail.body,'体测安排')
  api.page=()=>new Promise(resolve=>{finish=resolve})
  const pending=list.refresh();list.onUnload();finish({items:[],total:0,unread:0});await pending
  assert.equal(list.data.total,41)
  console.log('PASS 消息按页读取、详情按需确认阅读、离页后阻止陈旧结果更新')
 }finally{Object.assign(api,saved)}
}
