const {test}=require('node:test')
const assert=require('node:assert/strict')
const {invoke}=require('../dist/.build/cloudfunctions/backend/runtime')
const {createPoolFromEnv}=require('../dist/.build/cloudfunctions/backend/config')
test('HTTP 不接受 GET 写入，共享实例拒绝 TCP 初始化',async()=>{
 const result=await invoke('admin',{httpMethod:'GET',body:JSON.stringify({action:'createRound',args:[]})},{})
 assert.equal(result.statusCode,405)
 const saved=process.env.PG_TENANT_TYPE
 try{process.env.PG_TENANT_TYPE='SHARED';assert.throws(createPoolFromEnv,e=>e.code==='BACKEND_NOT_CONFIGURED'&&e.message.includes('DEDICATED'))}
 finally{if(saved===undefined)delete process.env.PG_TENANT_TYPE;else process.env.PG_TENANT_TYPE=saved}
})
test('网关负责 CORS 时函数不重复注入来源头，并记录脱敏业务失败码',async()=>{
 const saved={origin:process.env.ALLOWED_ORIGIN,cors:process.env.CORS_MODE},log=console.info,lines=[]
 try{
  process.env.ALLOWED_ORIGIN='https://school.example';process.env.CORS_MODE='gateway';console.info=value=>lines.push(value)
  const preflight=await invoke('auth',{httpMethod:'OPTIONS'},{})
  assert.equal(preflight.headers['access-control-allow-origin'],undefined)
  const result=await invoke('auth',{action:'login',args:['account','never-log-this-password']},{})
  assert.equal(result.success,false)
  assert(lines.some(line=>JSON.parse(line).code==='BACKEND_NOT_CONFIGURED'))
  assert(!lines.join('').includes('never-log-this-password'))
 }finally{console.info=log;for(const [key,value]of [['ALLOWED_ORIGIN',saved.origin],['CORS_MODE',saved.cors]]){if(value===undefined)delete process.env[key];else process.env[key]=value}}
})
