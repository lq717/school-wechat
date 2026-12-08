// 首个学校管理员的安全配置、平台账号创建与真实 HTTP 验证；不打印密码或令牌。
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process')
const root=path.resolve(__dirname,'..'),adminFile=path.join(root,'.env.business-admin.local'),sessionFile=path.join(root,'.env.business-session.local')
const envId='sports-project-dev-d0c0vbf2ec085',base='https://'+envId+'-1318275899.ap-shanghai.app.tcloudbase.com'
function protect(value,decrypt=false){
 const script=decrypt?'$ErrorActionPreference="Stop"; $s=ConvertTo-SecureString -String ([Console]::In.ReadToEnd()); $p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p); $s.Dispose() }':'$ErrorActionPreference="Stop"; $s=ConvertTo-SecureString -String ([Console]::In.ReadToEnd()) -AsPlainText -Force; try { [Console]::Out.Write((ConvertFrom-SecureString -SecureString $s)) } finally { $s.Dispose() }'
 const utf8='[Console]::InputEncoding=[System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); '
 const r=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',utf8+script],{input:value,encoding:'utf8',windowsHide:true})
 if(r.status!==0)throw Object.assign(new Error(),{code:'LOCAL_SECRET_FAILED'})
 return r.stdout
}
function load(){const s=JSON.parse(fs.readFileSync(adminFile,'utf8'));if(s.envId!==envId||s.scope!=='LSNU'||s.username!=='lsnu_admin')throw Object.assign(new Error(),{code:'ADMIN_TARGET_REJECTED'});return s}
function save(s){fs.writeFileSync(adminFile,JSON.stringify(s,null,2)+'\n')}
function managementClient(){
 const c=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.config/.cloudbase/auth.json'),'utf8')).credential,x=c?.domestic||c
 if(!x?.tmpSecretId||!x?.tmpSecretKey||!x?.tmpToken)throw Object.assign(new Error(),{code:'MANAGEMENT_CREDENTIAL_MISSING'})
 return new (require('tencentcloud-sdk-nodejs-tcb').tcb.v20180608.Client)({credential:{secretId:x.tmpSecretId,secretKey:x.tmpSecretKey,token:x.tmpToken},region:'ap-shanghai',profile:{httpProfile:{reqTimeout:20}}})
}
async function call(name,action,args=[],token){
 const r=await fetch(base+'/'+name,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({action,args}),signal:AbortSignal.timeout(30000),redirect:'error'})
 let b
 try { b=await r.json() } catch { throw Object.assign(new Error(),{code:'BUSINESS_RESPONSE_NOT_JSON',httpStatus:r.status,contentType:r.headers.get('content-type')}) }
 if(!r.ok||!b.success)throw Object.assign(new Error(),{code:b.error?.code||b.code||'BUSINESS_HTTP_FAILED',httpStatus:r.status})
 return b.data
}
async function main(){
 if(process.argv.includes('--prepare-local')){
  if(fs.existsSync(adminFile)){const s=load();console.log(JSON.stringify({prepared:true,username:s.username,uid:s.uid,reused:true}));return}
  const s={envId,scope:'LSNU',username:'lsnu_admin',uid:crypto.randomUUID(),protectedPassword:protect('Aa1!'+crypto.randomBytes(10).toString('hex')),status:'prepared'}
  fs.writeFileSync(adminFile,JSON.stringify(s,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({prepared:true,username:s.username,uid:s.uid,reused:false}));return
 }
 if(process.argv.includes('--create-user')){
  const s=load(),client=managementClient()
  const list=await client.DescribeUserList({EnvId:envId,UidList:[s.uid],PageNo:1,PageSize:1}),existing=list.Data?.UserList?.[0]
  if(existing){if(existing.Uid!==s.uid||existing.Name!==s.username)throw Object.assign(new Error(),{code:'EXISTING_USER_MISMATCH'});s.status='platform_created';save(s);console.log(JSON.stringify({created:true,username:s.username,uid:s.uid,reused:true}));return}
  s.status='create_submitted';save(s)
  const r=await client.CreateUser({EnvId:envId,Uid:s.uid,Name:s.username,Password:protect(s.protectedPassword,true),Type:'externalUser',UserStatus:'ACTIVE',NickName:'LSNU管理员'})
  if(r.Data?.Uid!==s.uid)throw Object.assign(new Error(),{code:'PLATFORM_UID_MISMATCH'})
  s.status='platform_created';s.requestId=r.RequestId;save(s);console.log(JSON.stringify({created:true,username:s.username,uid:s.uid,requestId:r.RequestId}));return
 }
 if(process.argv.includes('--login')){
  const s=load(),session=await call('auth','login',[s.username,protect(s.protectedPassword,true)])
  if(!session.roles?.some(role=>['administrator','super_administrator'].includes(role))||session.uid!==s.uid||!session.accessToken||!session.refreshToken)throw Object.assign(new Error(),{code:'ADMIN_LOGIN_IDENTITY_REJECTED'})
  fs.writeFileSync(sessionFile,JSON.stringify({envId,username:s.username,protectedSession:protect(JSON.stringify(session))},null,2)+'\n')
  console.log(JSON.stringify({loginPassed:true,username:s.username,roles:session.roles,student:session.student!==null}));return
 }
 if(process.argv.includes('--read-admin')){
  const state=JSON.parse(fs.readFileSync(sessionFile,'utf8'));if(state.envId!==envId)throw Object.assign(new Error(),{code:'SESSION_TARGET_REJECTED'})
  const session=JSON.parse(protect(state.protectedSession,true))
  for(const action of ['getOverview','getRounds','getSessions']){
   const data=await call('admin',action,[],session.accessToken)
   console.log(JSON.stringify({adminReadPassed:true,action,resultType:Array.isArray(data)?'array':typeof data,count:Array.isArray(data)?data.length:undefined}))
  }
  return
 }
 console.log(JSON.stringify({executed:false,actions:['--prepare-local','--create-user','--login','--read-admin']}))
}
if(require.main===module)main().catch(e=>{console.error(JSON.stringify({success:false,code:typeof e.code==='string'&&/^[A-Za-z0-9_.-]{1,100}$/.test(e.code)?e.code:'BUSINESS_ADMIN_FAILED',httpStatus:e.httpStatus,requestId:e.requestId}));process.exitCode=1})
exports.load=load;exports.protect=protect;exports.call=call;exports.managementClient=managementClient
