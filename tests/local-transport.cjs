const assert=require('node:assert/strict')
exports.run=async()=>{
 const {backendConfig,getLocalBackendUrl}=require('../miniprogram/config/backend.ts')
 assert.equal(backendConfig.useLocalInDevtools,false,'仓库默认配置必须连接云端，本机开发须显式选择')
 const {callCloud,savePlatformSession,getAccessToken,saveImpersonation,getImpersonation}=require('../miniprogram/services/cloud-client.ts')
 const oldWx=global.wx,config={...backendConfig},storage=new Map();let cloudCalls=0,localCalls=0,envVersion='develop',platform='devtools',offline=false
 global.wx={getSystemInfoSync:()=>({platform}),getAccountInfoSync:()=>({miniProgram:{envVersion}}),
  getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),
  request:options=>{localCalls++;if(options.data.action==='getAdviceStatus'){assert.equal(options.url,'http://127.0.0.1:5210/fitness');options.success({statusCode:200,data:{success:true,data:require('./fixtures/analysis-preview.cjs').createAdvicePreview({date:'2026-12-04',academicYear:'2026—2027',sex:'male'})}});return}assert.equal(options.url,'http://127.0.0.1:5200/auth');if(offline)options.fail({errMsg:'offline'});else options.success({statusCode:200,data:{success:true,data:{roles:['student']}}})},
  cloud:{callFunction:async()=>{cloudCalls++;return{result:{success:true,data:{roles:[]}}}}}}
 try{
  backendConfig.useLocalInDevtools=true
  assert.equal(getLocalBackendUrl(),'http://127.0.0.1:5200')
  savePlatformSession({uid:'local-user',accessToken:'local-only-token',refreshToken:'local-refresh',expiresAt:Date.now()+600000})
  saveImpersonation({id:'local-view',username:'local',roles:[],student:true,expiresAt:Date.now()+600000})
  await callCloud('auth','getSession');assert.equal(localCalls,1);assert.equal(cloudCalls,0)
  const advice=await require('../miniprogram/services/analysis.service.ts').analysisService.getAdviceStatus('local-report');assert.equal(advice.status,'ready');assert.equal(advice.advice.weeks.length,4);assert.equal(cloudCalls,0)
  offline=true;await assert.rejects(callCloud('auth','getSession'),e=>e.code==='NETWORK_ERROR'&&e.message.includes('npm run dev:local'));assert.equal(cloudCalls,0)
  for(const version of ['trial','release']){envVersion=version;assert.equal(getLocalBackendUrl(),'');assert.equal(getAccessToken(),'');assert.equal(getImpersonation(),null)}
  envVersion='develop';platform='ios';assert.equal(getLocalBackendUrl(),'')
  platform='devtools';backendConfig.useLocalInDevtools=false;assert.equal(getLocalBackendUrl(),'');assert.equal(getAccessToken(),'')
  await callCloud('auth','getSession');assert.equal(cloudCalls,1)
  backendConfig.useLocalInDevtools=true;assert.equal(getAccessToken(),'local-only-token')
  backendConfig.localBaseUrl='https://example.com';assert.throws(getLocalBackendUrl,/本机回环地址/)
 }finally{global.wx=oldWx;Object.assign(backendConfig,config)}
 console.log('PASS 本地传输、离线不回退、正式版禁用本地及本地/云端令牌与代入隔离')
}
