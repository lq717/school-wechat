// 仅给已授权的一次性迁移函数注入两个普通账号；密码不落明文文件、不输出。
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process')
async function main(){
 if(!process.argv.includes('--apply')){console.log(JSON.stringify({configured:false,functionName:'sports-db-migrate-once'}));return}
 const credential=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.config/.cloudbase/auth.json'),'utf8')).credential,current=credential?.domestic||credential
 if(!current?.tmpSecretId||!current?.tmpSecretKey||!current?.tmpToken)throw Object.assign(new Error(),{code:'MANAGEMENT_CREDENTIAL_UNAVAILABLE'})
 const {tcb}=require('tencentcloud-sdk-nodejs-tcb')
 const client=new tcb.v20180608.Client({credential:{secretId:current.tmpSecretId,secretKey:current.tmpSecretKey,token:current.tmpToken},region:'ap-shanghai',profile:{httpProfile:{reqTimeout:20}}})
 let values={MIGRATION_APPROVED:'disabled'}
 if(!process.argv.includes('--clear')){
  const state=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.env.plan-b-accounts.local'),'utf8'))
  if(state.instanceId!=='postgres-3wcf5w26'||state.accounts.length!==2||state.accounts.some(a=>a.status!=='created'||!['sports_app','sports_migrator'].includes(a.name)))throw Object.assign(new Error(),{code:'ACCOUNT_STATE_REJECTED'})
  const decrypted=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',
   '$ErrorActionPreference="Stop"; $state=[Console]::In.ReadToEnd() | ConvertFrom-Json; $result=@($state.accounts | ForEach-Object { $secure=ConvertTo-SecureString -String $_.protectedPassword; $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure); try { @{name=$_.name;password=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)} } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose() } }); ConvertTo-Json -InputObject $result -Compress'],
   {input:JSON.stringify(state),encoding:'utf8',windowsHide:true})
  if(decrypted.status!==0)throw Object.assign(new Error(),{code:'ACCOUNT_DECRYPTION_FAILED'})
  const accounts=JSON.parse(decrypted.stdout)
  const url=name=>{const u=new URL('postgresql://172.17.0.12:5432/postgres-3wcf5w26');u.username=name;u.password=accounts.find(a=>a.name===name).password;return u.toString()}
  values={NODE_ENV:'production',TCB_ENV:'sports-project-dev-d0c0vbf2ec085',PG_TENANT_TYPE:'DEDICATED',PGSSLMODE:'verify-full',PGSSLROOTCERT:'certs/ca.pem',PG_POOL_MAX:'1',PG_ALLOW_LOCALHOST:'false',PG_CONNECTION_TIMEOUT_MS:'5000',PG_IDLE_TIMEOUT_MS:'10000',PG_STATEMENT_TIMEOUT_MS:'60000',PG_LOCK_TIMEOUT_MS:'5000',PG_IDLE_IN_TRANSACTION_TIMEOUT_MS:'60000',PG_APPLICATION_NAME:'sports-migration',DATABASE_URL:url('sports_migrator'),APP_DATABASE_URL:url('sports_app'),MIGRATION_APPROVED:'0001-0005-fixed-manifest'}
 }
 const result=await client.UpdateFunctionConfiguration({EnvId:'sports-project-dev-d0c0vbf2ec085',FunctionName:'sports-db-migrate-once',Environment:{Variables:Object.entries(values).map(([Key,Value])=>({Key,Value}))}})
 console.log(JSON.stringify({configured:true,cleared:process.argv.includes('--clear'),requestId:result.RequestId}))
}
main().catch(error=>{console.error(JSON.stringify({configured:false,code:typeof error.code==='string'&&/^[a-zA-Z0-9_.]{1,100}$/.test(error.code)?error.code:'MIGRATION_CONFIG_FAILED'}));process.exitCode=1})
