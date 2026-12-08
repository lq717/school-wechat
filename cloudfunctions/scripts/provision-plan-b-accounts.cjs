// 已授权的方案 B 账号初始化；不迁移、不部署函数、不输出密码。
// 使用 Windows 当前用户 DPAPI 保护本地凭据，失败不自动重试/覆盖账号。
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const crypto=require('node:crypto'),{spawnSync}=require('node:child_process')
const superadmin=process.argv.includes('--superadmin')
const accountNames=superadmin?['sports_superadmin']:['sports_migrator','sports_app']
const accountType=superadmin?'tencentDBSuper':'normal'
const stateFile=path.resolve(__dirname,superadmin?'../.env.plan-b-superadmin.local':'../.env.plan-b-accounts.local')
async function main(){
  if(!process.argv.includes('--apply')){
    console.log(JSON.stringify({executed:false,accounts:accountNames,type:accountType}));return
  }
  if(process.platform!=='win32')throw Object.assign(new Error(),{code:'WINDOWS_DPAPI_REQUIRED'})
  if(fs.existsSync(stateFile))throw Object.assign(new Error(),{code:'LOCAL_STATE_EXISTS_REVIEW_BEFORE_RETRY'})
  const credential=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.config/.cloudbase/auth.json'),'utf8')).credential
  const current=credential?.domestic||credential
  if(!current?.tmpSecretId||!current?.tmpSecretKey||!current?.tmpToken)
    throw Object.assign(new Error(),{code:'MANAGEMENT_CREDENTIAL_UNAVAILABLE'})
  const accounts=accountNames.map(name=>({name,password:'Aa1!'+crypto.randomBytes(14).toString('hex')}))
  const protection=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',
    '$ErrorActionPreference="Stop"; $items=[Console]::In.ReadToEnd() | ConvertFrom-Json; $result=@($items | ForEach-Object { @{name=$_.name; protectedPassword=(ConvertTo-SecureString -String $_.password -AsPlainText -Force | ConvertFrom-SecureString)} }); ConvertTo-Json -InputObject $result -Compress'],
    {input:JSON.stringify(accounts),encoding:'utf8',windowsHide:true})
  if(protection.status!==0)throw Object.assign(new Error(),{code:'DPAPI_PROTECTION_FAILED'})
  const protectedAccounts=JSON.parse(protection.stdout)
  if(protectedAccounts.length!==accounts.length||protectedAccounts.some(a=>!a.protectedPassword))
    throw Object.assign(new Error(),{code:'DPAPI_RESULT_INVALID'})
  const state={environmentId:'sports-project-dev-d0c0vbf2ec085',instanceId:'postgres-3wcf5w26',region:'ap-shanghai',
    protection:'Windows CurrentUser DPAPI',accounts:protectedAccounts.map(a=>({...a,status:'not_submitted'}))}
  // 必须先持久化加密凭据，避免创建成功后丢失随机密码；已有文件绝不覆盖。
  fs.writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n',{flag:'wx'})
  const {CommonClient}=require('tencentcloud-sdk-nodejs-common/tencentcloud/common/common_client')
  const client=new CommonClient('postgres.tencentcloudapi.com','2017-03-12',{
    credential:{secretId:current.tmpSecretId,secretKey:current.tmpSecretKey,token:current.tmpToken},region:'ap-shanghai',
    profile:{httpProfile:{reqTimeout:20}}})
  for(const account of accounts){
    const record=state.accounts.find(a=>a.name===account.name)
    record.status='submitted_outcome_unknown'
    fs.writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n')
    try{
      const response=await client.request('CreateAccount',{DBInstanceId:state.instanceId,UserName:account.name,
        Type:accountType,Password:account.password,OpenCam:false,Remark:'sports_plan_b'})
      record.status='created';record.requestId=response.RequestId
      fs.writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n')
      console.log(JSON.stringify({account:account.name,created:true,requestId:response.RequestId}))
    }catch(error){
      // 未知结果保持 submitted 状态，必须先只读查询；不自动重新创建。
      record.errorCode=typeof error.code==='string'&&/^[a-zA-Z0-9_.]{1,100}$/.test(error.code)?error.code:'ACCOUNT_CREATE_FAILED'
      if(typeof error.requestId==='string')record.requestId=error.requestId
      fs.writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n')
      throw error
    }
  }
}
main().catch(error=>{
  const code=typeof error.code==='string'&&/^[a-zA-Z0-9_.]{1,100}$/.test(error.code)?error.code:'ACCOUNT_PROVISION_FAILED'
  console.error(JSON.stringify({success:false,code,requestId:error.requestId||null}));process.exitCode=1
})
