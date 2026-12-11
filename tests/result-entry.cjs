const assert=require('node:assert/strict')
const fs=require('node:fs')
exports.run=async()=>{
 let definition;global.Component=value=>definition=value
 const file='../miniprogram/pages/results/results.ts';delete require.cache[require.resolve(file)];require(file);delete global.Component
 const page={data:JSON.parse(JSON.stringify(definition.data)),setData(value){Object.assign(this.data,value)}}
 for(const [key,fn] of Object.entries(definition.methods))page[key]=fn.bind(page)
 const oldWx=global.wx,calls=[],notices=[]
 global.wx={...oldWx,navigateTo:options=>calls.push(options),showToast:options=>notices.push(options.title)}
 try{
  page.goAnalysis();assert.equal(calls.length,0);assert.equal(notices.length,1)
  page.data.selected={id:'report/a'};page.goAnalysis();page.goAdvice()
  assert.equal(calls[0].url,'/analysis/pages/analysis/analysis?reportId=report%2Fa')
  assert.equal(calls[1].url,'/analysis/pages/advice/advice?reportId=report%2Fa')
  const app=JSON.parse(fs.readFileSync('miniprogram/app.json','utf8'))
  for(const call of calls){const route=call.url.split('?')[0].slice(1);assert(app.subPackages.some(pack=>pack.pages.some(p=>pack.root+'/'+p===route)))}
  const originalError=console.error;console.error=()=>{}
  try{calls[0].fail({errMsg:'navigateTo:fail page limit exceed'});assert(notices.at(-1).includes('层级'))}finally{console.error=originalError}
  console.log('PASS 成绩入口：选中记录参数、分析/建议分包路由及失败提示')
 }finally{global.wx=oldWx}
}
