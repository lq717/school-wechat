const assert = require('node:assert/strict')
exports.run = async () => {
  const { backendConfig } = require('../miniprogram/config/backend.ts')
  const { appointmentService } = require('../miniprogram/services/appointment.service.ts')
  const { callCloud } = require('../miniprogram/services/cloud-client.ts')
  const originalWx = global.wx
  const originalEnv=backendConfig.cloudEnvId
  backendConfig.cloudEnvId=''
  await assert.rejects(appointmentService.getSlots(), error => error.code === 'BACKEND_NOT_CONFIGURED')
  let removed=false,request,cache={accessToken:'test-token',refreshToken:'test-refresh',expiresAt:Date.now()+3600000}
  backendConfig.cloudEnvId='test-only-environment'
  global.wx={
    getStorageSync:()=>cache,setStorageSync:(_key,value)=>{cache=value},
    removeStorageSync:()=>{removed=true;cache=null},
    cloud:{callFunction:async value=>{request=value;return {result:{success:true,data:[]}}}},
  }
  try{
    assert.deepEqual(await appointmentService.getSlots(),[])
    assert.equal(request.name,'appointment')
    assert.deepEqual(request.data,{action:'getSlots',args:[],accessToken:'test-token'})
    global.wx.cloud.callFunction=async()=>({result:{success:false,error:{code:'UNAUTHENTICATED',message:'登录过期'}}})
    await assert.rejects(callCloud('auth','getStudent'),error=>error.code==='UNAUTHENTICATED')
    assert(removed)
    removed=false;cache={accessToken:'newer-session',refreshToken:'new-refresh',expiresAt:Date.now()+3600000}
    await assert.rejects(callCloud('auth','getStudent',[],'expired-session'),error=>error.code==='UNAUTHENTICATED')
    assert.equal(removed,false,'旧会话错误不能清除新会话')
    global.wx.cloud.callFunction=async()=>{throw new Error('network')}
    await assert.rejects(callCloud('auth','getStudent'),error=>error.code==='NETWORK_ERROR')
    cache={accessToken:'expired',refreshToken:'platform-refresh',expiresAt:1}
    let refreshes=0,writes=0
    global.wx.cloud.callFunction=async input=>{
      if(input.data.action==='refresh'){
        refreshes++
        assert.deepEqual(input.data.args,['platform-refresh'])
        assert.equal(input.data.accessToken,undefined,'刷新请求不携带过期 access token')
        await new Promise(resolve=>setTimeout(resolve,5))
        return {result:{success:true,data:{accessToken:'rotated',refreshToken:'rotated-refresh',expiresAt:Date.now()+3600000}}}
      }
      writes++;assert.equal(input.data.accessToken,'rotated')
      return {result:{success:true,data:[]}}
    }
    await Promise.all([appointmentService.getSlots(),appointmentService.getBookings()])
    assert.equal(refreshes,1,'并发查询只刷新一次，避免平台 refresh token 轮换冲突')
    assert.equal(writes,2)
    cache={accessToken:'still-expired',refreshToken:'refresh-to-fail',expiresAt:1}
    global.wx.cloud.callFunction=async()=>({result:{success:false,error:{code:'AUTH_SERVICE_UNAVAILABLE',message:'平台暂不可用'}}})
    await assert.rejects(appointmentService.getSlots(),error=>error.code==='AUTH_SERVICE_UNAVAILABLE')
    assert.equal(cache.refreshToken,'refresh-to-fail','平台故障保留登录信息')
  }finally{backendConfig.cloudEnvId=originalEnv;global.wx=originalWx}
  console.log('PASS 平台令牌传递、并发刷新、过期处理、切换身份隔离与服务故障保留会话')
}

