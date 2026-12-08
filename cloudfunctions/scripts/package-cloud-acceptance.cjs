// 本地构建固定迁移包及私有调度包；不注入密码，不操作云端。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const root=path.resolve(__dirname,'../..'),releasePath=path.join(root,'docs/cloud-acceptance-release-2026-12-06.json'),release=JSON.parse(fs.readFileSync(releasePath,'utf8'))
if(!release.baseline.matching||release.pendingMigrations.length!==12)throw new Error('Reviewed migration baseline required')
const snapshot=JSON.parse(fs.readFileSync(path.join(root,'.local-tools/cloud-acceptance-20261206/catalog.json'),'utf8'))
const tables=['analysis_personal','exempt_applications','exempt_attachments','exempt_events']
const baseline={tables,columns:snapshot.columns.filter(x=>tables.includes(x.table)).map(x=>[x.table,x.name,x.type,x.udt,x.nullable,x.default]),constraints:snapshot.constraints.filter(x=>tables.includes(x.table.replace('fitness.',''))).map(x=>[x.table,x.name,x.definition])}
const manifest={environmentId:release.environmentId,database:release.database,files:release.allMigrations,adoptVersions:release.baseline.missingChecksums,baseline}
function copy(from,to){fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to)}
for(const [folder,entry]of [['sports-db-migrate-once','acceptance-migrate'],['sports-system-worker','system-tasks']]){
 const out=path.join(root,'cloudfunctions/dist',folder)
 const buildRoot=path.resolve(root,'cloudfunctions/dist')
 if(!path.resolve(out).startsWith(buildRoot+path.sep))throw new Error('Build output outside workspace')
 fs.rmSync(out,{recursive:true,force:true})
 fs.mkdirSync(out,{recursive:true});copy(path.join(root,'cloudfunctions/diagnostics',entry,'index.cjs'),path.join(out,'index.js'))
 fs.cpSync(path.join(root,'cloudfunctions/dist/admin/_compiled'),path.join(out,'_compiled'),{recursive:true});fs.cpSync(path.join(root,'cloudfunctions/dist/admin/certs'),path.join(out,'certs'),{recursive:true})
 for(const name of ['package.json','package-lock.json'])copy(path.join(root,'cloudfunctions/dist/admin',name),path.join(out,name))
 if(entry==='acceptance-migrate'){
  const body=JSON.stringify(manifest,null,2)+'\n';fs.writeFileSync(path.join(out,'manifest.json'),body);release.migrationRunner={name:folder,manifestSha256:crypto.createHash('sha256').update(body).digest('hex'),invokeApproved:false,clearCredentialsAfterRun:true,createNewFunction:false}
  copy(path.join(root,'cloudfunctions/scripts/migration-runner.cjs'),path.join(out,'migration-runner.cjs'))
  for(const file of manifest.files)copy(path.join(root,'database/migrations',file.name),path.join(out,'migrations',file.name))
 }
}
release.trustedWorkers={systemTasks:{name:'sports-system-worker',runtime:'Nodejs20.19',memoryMB:256,timeoutSeconds:120,poolMax:2,httpRoute:false,clientInvocation:'deny',cron:'0 */5 * * * * *',invocationsPer30Days:8640,enabledOnlyAfterPrivatePolicyVerified:true},advice:{status:'pending_real_generator_and_analysis_pipeline',paidModelInvocationApproved:false}}
fs.writeFileSync(releasePath,JSON.stringify(release,null,2)+'\n');console.log(JSON.stringify({packaged:true,migrations:manifest.files.length,applyPending:12,baselineAdoption:2,privateWorkerPrepared:true,cloudWrites:false}))
