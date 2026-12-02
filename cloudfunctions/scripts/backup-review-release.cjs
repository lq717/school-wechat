// 只读备份，签名下载地址和运行环境不输出、不写入仓库。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {managementClient,protect}=require('./business-admin.cjs')
const superAdmin=process.argv.includes('--super-admin')
const impersonation=process.argv.includes('--impersonation')
const queryBudget=process.argv.includes('--query-budget')
const dir=path.resolve(__dirname,'../../.local-tools/'+(queryBudget?'query-budget-release-20261129':impersonation?'impersonation-release-20261129':superAdmin?'super-admin-release-20261129':'review-release-20261129')),envId='sports-project-dev-d0c0vbf2ec085'
async function main(){
 fs.mkdirSync(dir,{recursive:true});const client=managementClient(),summary=[]
 await Promise.all((queryBudget?['appointment','checkin','fitness','admin']:impersonation?['auth','appointment','checkin','fitness','admin']:superAdmin?['auth']:['auth','checkin','admin']).map(async name=>{
  const file=path.join(dir,name+'.zip');if(fs.existsSync(file)){if((impersonation||queryBudget)&&fs.existsSync(path.join(dir,name+'.protected.json'))){summary.push({functionName:name,reusedBackup:true});return}throw Object.assign(new Error(),{code:'BACKUP_ALREADY_EXISTS'})}
  const config=await client.GetFunction({EnvId:envId,FunctionName:name,ShowCode:'FALSE'})
  if(config.Status!=='Active')throw Object.assign(new Error(),{code:'FUNCTION_NOT_ACTIVE'})
  const d=await client.DownloadFunction({EnvId:envId,FunctionName:name,Qualifier:'$LATEST'})
  if(!d.Url||d.SCFErrorCode)throw Object.assign(new Error(),{code:'FUNCTION_DOWNLOAD_UNAVAILABLE'})
  const r=await fetch(d.Url,{signal:AbortSignal.timeout(120000)});if(!r.ok)throw Object.assign(new Error(),{code:'FUNCTION_DOWNLOAD_FAILED'})
  const bytes=Buffer.from(await r.arrayBuffer());fs.writeFileSync(file,bytes,{flag:'wx'})
  fs.writeFileSync(path.join(dir,name+'.protected.json'),JSON.stringify({protectedConfig:protect(JSON.stringify(config))}),{flag:'wx'})
  summary.push({functionName:name,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),requestId:d.RequestId})
 }))
 const r=await fetch('https://'+envId+'-1318275899.tcloudbaseapp.com/?backup=20261129',{signal:AbortSignal.timeout(30000)});if(!r.ok)throw Object.assign(new Error(),{code:'HOSTING_BACKUP_FAILED'})
 const body=await r.text();if(!body.includes('<html'))throw Object.assign(new Error(),{code:'HOSTING_BACKUP_INVALID'})
 fs.writeFileSync(path.join(dir,'index.html'),body,{flag:'wx'});fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(summary,null,2)+'\n')
 console.log(JSON.stringify({backupComplete:true,functions:summary,indexSaved:true}))
}
main().catch(e=>{console.error(JSON.stringify({success:false,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:'RELEASE_BACKUP_FAILED'}));process.exitCode=1})
