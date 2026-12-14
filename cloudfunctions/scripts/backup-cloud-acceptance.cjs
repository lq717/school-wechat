// 本轮只读回退备份；配置使用 DPAPI，签名下载地址仅存在内存。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {managementClient,protect}=require('./business-admin.cjs')
const envId='sports-project-dev-d0c0vbf2ec085',dir=path.resolve(__dirname,'../../.local-tools/cloud-acceptance-20261206/backup')
async function main(){
 fs.mkdirSync(dir,{recursive:true});const client=managementClient(),summary=[]
 const names=['auth','appointment','checkin','fitness','admin',...(process.argv.includes('--include-migration-runner')?['sports-db-migrate-once']:[])]
 for(const name of names){
  const file=path.join(dir,name+'.zip'),configFile=path.join(dir,name+'.protected.json')
  if(fs.existsSync(file)&&fs.existsSync(configFile)){summary.push({name,reusedBackup:true,bytes:fs.statSync(file).size});continue}
  const config=await client.GetFunction({EnvId:envId,FunctionName:name,ShowCode:'FALSE'});if(config.Status!=='Active')throw Object.assign(new Error(),{code:'FUNCTION_NOT_ACTIVE'})
  const download=await client.DownloadFunction({EnvId:envId,FunctionName:name,Qualifier:'$LATEST'});if(!download.Url||download.SCFErrorCode)throw Object.assign(new Error(),{code:'DOWNLOAD_NOT_AVAILABLE'})
  const response=await fetch(download.Url,{signal:AbortSignal.timeout(120000)});if(!response.ok)throw Object.assign(new Error(),{code:'DOWNLOAD_FAILED'})
  const bytes=Buffer.from(await response.arrayBuffer());fs.writeFileSync(file,bytes,{flag:'wx'});fs.writeFileSync(configFile,JSON.stringify({protectedConfig:protect(JSON.stringify(config))})+'\n',{flag:'wx'})
  const item={name,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),requestId:download.RequestId};summary.push(item);console.log(JSON.stringify({backupSaved:true,...item}))
 }
 const index=path.join(dir,'index.html');if(!fs.existsSync(index)){const response=await fetch('https://'+envId+'-1318275899.tcloudbaseapp.com/?backup=20261206',{signal:AbortSignal.timeout(30000)});if(!response.ok)throw Object.assign(new Error(),{code:'HOSTING_BACKUP_FAILED'});const content=await response.text();if(!content.includes('<html'))throw Object.assign(new Error(),{code:'HOSTING_BACKUP_INVALID'});fs.writeFileSync(index,content,{flag:'wx'})}
 fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify({backupComplete:true,functions:summary.length,indexSaved:true,cloudWrites:false}))
}
main().catch(e=>{console.error(JSON.stringify({backupComplete:false,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:'BACKUP_FAILED'}));process.exitCode=1})
