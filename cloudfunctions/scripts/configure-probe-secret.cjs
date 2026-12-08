// 仅从本地受控环境读取密码；通过官方TCB SDK配置本次临时函数，不打印密钥。
// 必须由用户授权测试后显式传--apply；不能用于正式业务函数。
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
async function configure(){
  const {poolOptionsFromEnv}=require('../dist/.build/cloudfunctions/backend/config')
  const options=poolOptionsFromEnv()
  const url=new URL(options.connectionString)
  // 用户确认密码来自CloudBase入口后，仅核验已由只读SQL确认存在的平台管理角色。
  // 不改变本机文件、不尝试其他角色；此选项只用于既有临时只读诊断。
  if(process.argv.includes('--platform-login')){
    url.username='cloudbase_postgres_postgres_3wcf5w26'
    options.connectionString=url.toString()
  }
  if(process.env.NODE_ENV!=='production'||options.max!==2||!options.ssl||
    options.ssl.rejectUnauthorized!==true||url.hostname!=='172.17.0.12'||
    Number(url.port||5432)!==5432||decodeURIComponent(url.pathname.slice(1))!=='postgres-3wcf5w26'){
    throw Object.assign(new Error('目标配置不匹配'),{code:'PROBE_CONFIG_REJECTED'})
  }
  const credential=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.config/.cloudbase/auth.json'),'utf8')).credential
  const current=credential?.domestic||credential
  if(!current?.tmpSecretId||!current?.tmpSecretKey||!current?.tmpToken){
    throw Object.assign(new Error('缺少临时身份凭据'),{code:'MANAGEMENT_CREDENTIAL_UNAVAILABLE'})
  }
  const {tcb}=require('tencentcloud-sdk-nodejs-tcb')
  const client=new tcb.v20180608.Client({credential:{secretId:current.tmpSecretId,
    secretKey:current.tmpSecretKey,token:current.tmpToken},region:'ap-shanghai',
    profile:{httpProfile:{reqTimeout:20}}})
  const values={NODE_ENV:'production',PG_TENANT_TYPE:'DEDICATED',PGSSLMODE:'verify-full',
    PG_POOL_MAX:'2',PG_ALLOW_LOCALHOST:'false',PGSSLROOTCERT:'certs/ca.pem',
    PG_CONNECTION_TIMEOUT_MS:String(options.connectionTimeoutMillis),
    PG_STATEMENT_TIMEOUT_MS:String(options.statement_timeout),PG_LOCK_TIMEOUT_MS:String(options.lock_timeout),
    PG_IDLE_IN_TRANSACTION_TIMEOUT_MS:String(options.idle_in_transaction_session_timeout),
    PG_APPLICATION_NAME:'sports-connection-check',DATABASE_URL:options.connectionString}
  const result=await client.UpdateFunctionConfiguration({EnvId:'sports-project-dev-d0c0vbf2ec085',
    FunctionName:'sports-private-net-probe',Environment:{Variables:Object.entries(values).map(([Key,Value])=>({Key,Value}))}})
  console.log(JSON.stringify({configured:true,functionName:'sports-private-net-probe',requestId:result.RequestId}))
}
if(process.argv.includes('--apply'))configure().catch(error=>{
  const code=typeof error.code==='string'&&/^[a-zA-Z0-9_.]{1,80}$/.test(error.code)?error.code:'PROBE_CONFIG_FAILED'
  console.error(JSON.stringify({configured:false,code}));process.exitCode=1
})
else console.log('未执行云端配置；仅在已授权临时测试后使用--apply。不回显数据库或管理凭据。')
