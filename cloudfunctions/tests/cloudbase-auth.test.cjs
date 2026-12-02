const {test}=require('node:test')
const assert=require('node:assert/strict')
const {createCloudBaseProvider}=require('../dist/.build/cloudfunctions/backend/cloudbase-auth')
const unavailableManager={getUser:async()=>null,createUser:async input=>({uid:input.uid}),resetPassword:async()=>{}}
const origin='https://test-env.api.tcloudbasegateway.com/auth/v1'
const session={sub:'platform-uid',access_token:'platform-access-token',refresh_token:'platform-refresh-token',expires_in:7200}
test('官方 Auth HTTP 登录、刷新、校验和退出使用正确端点及 Bearer，不自行签发令牌',async()=>{
 const requests=[]
 const provider=createCloudBaseProvider({baseUrl:origin,clientId:'test-client'},unavailableManager,async(url,options)=>{
   requests.push({url:String(url),options})
   const data=String(url).includes('/user/me')?{sub:'platform-uid',status:'ACTIVE'}:
     String(url).includes('/user/signout')?{}:session
   return new Response(JSON.stringify(data),{status:200})
 })
 const signed=await provider.login('000001','Secret-password-123!')
 assert.deepEqual(signed,{uid:'platform-uid',accessToken:'platform-access-token',refreshToken:'platform-refresh-token',expiresIn:7200})
 assert.equal(new URL(requests[0].url).pathname,'/auth/v1/signin')
 assert.deepEqual(JSON.parse(requests[0].options.body),{username:'000001',password:'Secret-password-123!'})
 assert.equal(new URL(requests[0].url).searchParams.get('client_id'),'test-client')
 await provider.refresh('old-refresh')
 assert.deepEqual(JSON.parse(requests[1].options.body),{grant_type:'refresh_token',refresh_token:'old-refresh'})
 assert.deepEqual(await provider.verify('verified-access'),{uid:'platform-uid'})
 assert.equal(new Headers(requests[2].options.headers).get('authorization'),'Bearer verified-access')
 assert.equal(new URL(requests[2].url).pathname,'/auth/v1/user/me')
 await provider.logout('verified-access')
 assert.equal(new URL(requests[3].url).pathname,'/auth/v1/user/signout')
})
test('平台不可用不等于凭据错误，错误详情不能泄露给客户端',async()=>{
 const network=createCloudBaseProvider({baseUrl:origin},unavailableManager,async()=>{throw new Error('secret connection')})
 await assert.rejects(network.verify('access'),e=>e.code==='AUTH_SERVICE_UNAVAILABLE'&&!e.message.includes('secret'))
 const invalid=createCloudBaseProvider({baseUrl:origin},unavailableManager,async()=>new Response(JSON.stringify({error:'invalid_password',error_description:'sensitive'}),{status:400}))
 await assert.rejects(invalid.login('000001','incorrect'),e=>e.code==='UNAUTHENTICATED'&&!e.message.includes('sensitive'))
 const malformed=createCloudBaseProvider({baseUrl:origin},unavailableManager,async()=>new Response('{}',{status:200}))
 await assert.rejects(malformed.verify('anything'),e=>e.code==='AUTH_SERVICE_UNAVAILABLE')
})
test('预录平台 UID 重试保持一致，已有 UID 的用户名不一致时拒绝认领',async()=>{
 const user={uid:'expected-uid',username:'000001'}
 const provider=createCloudBaseProvider({baseUrl:origin},{...unavailableManager,getUser:async()=>user},async()=>{throw new Error('unexpected')})
 assert.deepEqual(await provider.ensureUser({uid:'expected-uid',username:'000001',password:'Not-stored-123!'}),{uid:'expected-uid'})
 await assert.rejects(provider.ensureUser({uid:'expected-uid',username:'another',password:'Not-stored-123!'}),e=>e.code==='CONFLICT')
})
