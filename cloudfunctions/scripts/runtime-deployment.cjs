// 默认只报告配置；--prepare-local 仅保存本机 DPAPI 密文。
// --apply --function <固定名称> 需另行获得正式部署及凭据注入授权。
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto')
const {spawnSync}=require('node:child_process')
const root=path.resolve(__dirname,'..'),statePath=path.join(root,'.env.runtime-protected.local')
const names=['auth','appointment','checkin','fitness','admin']
function dpapi(value,decrypt=false){
 const command=decrypt
  ? '$ErrorActionPreference="Stop"; $secure=ConvertTo-SecureString -String ([Console]::In.ReadToEnd()); $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure); try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose() }'
  : '$ErrorActionPreference="Stop"; $secure=ConvertTo-SecureString -String ([Console]::In.ReadToEnd()) -AsPlainText -Force; try { [Console]::Out.Write((ConvertFrom-SecureString -SecureString $secure)) } finally { $secure.Dispose() }'
 const result=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',command],{input:value,encoding:'utf8',windowsHide:true})
 if(result.status!==0)throw Object.assign(new Error(),{code:'DPAPI_FAILED'})
 return result.stdout
}
function validate(env){
 const options=require('../dist/.build/cloudfunctions/backend/config').poolOptionsFromEnv({...env,PGSSLROOTCERT:path.resolve(root,'../Tencent-SSL/TencentDB-PG-SSL-CA/ca.pem')})
 const u=new URL(options.connectionString)
 if(env.SCHOOL_SCOPE!=='LSNU'||env.TCB_ENV!=='sports-project-dev-d0c0vbf2ec085'||env.WECHAT_APP_ID!=='wx10df80d6d2eb526a'||env.NODE_ENV!=='production'||env.PGSSLMODE!=='verify-full'||options.ssl?.rejectUnauthorized!==true||options.max!==2||u.username!=='sports_app'||u.hostname!=='172.17.0.12'||u.port!=='5432'||u.pathname!=='/postgres-3wcf5w26'||!/^[a-f0-9]{64}$/.test(env.CREDENTIAL_KEY))throw Object.assign(new Error(),{code:'RUNTIME_CONFIG_REJECTED'})
}
async function main(){
 if(process.argv.includes('--prepare-local')){
  if(fs.existsSync(statePath)){
   const state=JSON.parse(fs.readFileSync(statePath,'utf8'));validate(JSON.parse(dpapi(state.protectedEnvironment,true)))
   console.log(JSON.stringify({prepared:true,reusedExistingKey:true,school:'LSNU',cloudWrites:false}));return
  }
  const accounts=JSON.parse(fs.readFileSync(path.join(root,'.env.plan-b-accounts.local'),'utf8'))
  const app=accounts.accounts.find(a=>a.name==='sports_app'&&a.status==='created')
  if(accounts.instanceId!=='postgres-3wcf5w26'||!app)throw Object.assign(new Error(),{code:'RUNTIME_ACCOUNT_MISSING'})
  const url=new URL('postgresql://172.17.0.12:5432/postgres-3wcf5w26');url.username='sports_app';url.password=dpapi(app.protectedPassword,true)
  const env={NODE_ENV:'production',PG_TENANT_TYPE:'DEDICATED',TCB_ENV:'sports-project-dev-d0c0vbf2ec085',TCB_REGION:'ap-shanghai',DATABASE_URL:url.toString(),PG_POOL_MAX:'2',PG_CONNECTION_TIMEOUT_MS:'5000',PG_IDLE_TIMEOUT_MS:'10000',PG_STATEMENT_TIMEOUT_MS:'10000',PG_LOCK_TIMEOUT_MS:'3000',PG_IDLE_IN_TRANSACTION_TIMEOUT_MS:'15000',PG_APPLICATION_NAME:'sports-runtime',PGSSLMODE:'verify-full',PGSSLROOTCERT:'certs/ca.pem',PG_ALLOW_LOCALHOST:'false',SCHOOL_SCOPE:'LSNU',WECHAT_APP_ID:'wx10df80d6d2eb526a',CREDENTIAL_KEY:crypto.randomBytes(32).toString('hex'),CLOUDBASE_AUTH_BASE_URL:'https://sports-project-dev-d0c0vbf2ec085.api.tcloudbasegateway.com/auth/v1',CLOUDBASE_AUTH_CLIENT_ID:'sports-project-dev-d0c0vbf2ec085',CORS_MODE:'gateway'}
  validate(env)
  fs.writeFileSync(statePath,JSON.stringify({environmentId:env.TCB_ENV,schoolName:'乐山师范学院',schoolScope:'LSNU',protection:'Windows CurrentUser DPAPI',protectedEnvironment:dpapi(JSON.stringify(env))},null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify({prepared:true,reusedExistingKey:false,school:'LSNU',cloudWrites:false}));return
 }
 if(!process.argv.includes('--apply')&&!process.argv.includes('--verify')){console.log(JSON.stringify({cloudWrites:false,localPrepared:fs.existsSync(statePath),functions:names,school:'LSNU'}));return}
 const flag=process.argv.indexOf('--function'),name=process.argv[flag+1]
 if(flag<0||!names.includes(name))throw Object.assign(new Error(),{code:'FUNCTION_NOT_ALLOWED'})
 const state=JSON.parse(fs.readFileSync(statePath,'utf8')),env=JSON.parse(dpapi(state.protectedEnvironment,true));validate(env)
 const credential=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.config/.cloudbase/auth.json'),'utf8')).credential,current=credential?.domestic||credential
 if(!current?.tmpSecretId||!current?.tmpSecretKey||!current?.tmpToken)throw Object.assign(new Error(),{code:'MANAGEMENT_CREDENTIAL_UNAVAILABLE'})
 const {tcb}=require('tencentcloud-sdk-nodejs-tcb')
 const client=new tcb.v20180608.Client({credential:{secretId:current.tmpSecretId,secretKey:current.tmpSecretKey,token:current.tmpToken},region:'ap-shanghai',profile:{httpProfile:{reqTimeout:20}}})
 if(process.argv.includes('--verify')){
  const result=await client.GetFunction({EnvId:env.TCB_ENV,FunctionName:name,ShowCode:'FALSE'})
  const actual=Object.fromEntries((result.Environment?.Variables||[]).map(v=>[v.Key,v.Value]))
  const mismatchKeys=Object.keys(env).filter(key=>actual[key]!==env[key])
  const metadataMatch=result.Runtime==='Nodejs20.19'&&result.Status==='Active'&&result.MemorySize===(name==='admin'?512:256)&&result.Timeout===(name==='admin'?120:30)
  console.log(JSON.stringify({verified:mismatchKeys.length===0&&metadataMatch,functionName:name,mismatchKeys,metadataMatch,requestId:result.RequestId}))
  if(mismatchKeys.length||!metadataMatch)throw Object.assign(new Error(),{code:'RUNTIME_READBACK_MISMATCH'})
  return
 }
 const result=await client.UpdateFunctionConfiguration({EnvId:env.TCB_ENV,FunctionName:name,MemorySize:name==='admin'?512:256,Timeout:name==='admin'?120:30,Environment:{Variables:Object.entries(env).map(([Key,Value])=>({Key,Value}))},PublicNetConfig:{PublicNetStatus:'ENABLE',EipConfig:{EipStatus:'DISABLE'}}})
 console.log(JSON.stringify({configured:true,functionName:name,requestId:result.RequestId}))
}
main().catch(error=>{console.error(JSON.stringify({success:false,code:typeof error.code==='string'&&/^[a-zA-Z0-9_.]{1,100}$/.test(error.code)?error.code:'RUNTIME_DEPLOYMENT_FAILED'}));process.exitCode=1})
