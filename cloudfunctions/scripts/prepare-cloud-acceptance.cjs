// 本地发布计划与历史基线核对；不连接云端、不执行云端SQL、不读取密钥。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {PGlite}=require('@electric-sql/pglite')
const root=path.resolve(__dirname,'../..'),folder=path.join(root,'.local-tools/cloud-acceptance-20261206'),hash=v=>crypto.createHash('sha256').update(v).digest('hex')
async function main(){
 const history=JSON.parse(fs.readFileSync(path.join(folder,'history.json'),'utf8')),cloud=JSON.parse(fs.readFileSync(path.join(folder,'catalog.json'),'utf8'))
 const sources=fs.readdirSync(path.join(root,'database/migrations')).filter(x=>x.endsWith('.sql')).sort().map(name=>{const sql=fs.readFileSync(path.join(root,'database/migrations',name),'utf8');return{name,version:name.slice(0,-4),sql,sha256:hash(sql.replace(/\r\n/g,'\n'))}})
 for(const row of history){const file=sources.find(f=>f.version===row.version);assert(file,'Missing historical source');if(row.checksum)assert.equal(file.sha256,row.checksum,'Historical checksum drift: '+row.version)}
 const db=new PGlite(),differences=[]
 try{
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE fitness_runtime;')
  for(const file of sources.filter(f=>history.some(h=>h.version===f.version)))await db.exec(file.sql)
  const tables=['exempt_applications','exempt_attachments','exempt_events','analysis_personal','test_rounds','fitness_reports','result_batches']
  const expected=(await db.query("SELECT table_name AS table,column_name AS name,data_type AS type,udt_name AS udt,is_nullable AS nullable,column_default AS default FROM information_schema.columns WHERE table_schema='fitness' ORDER BY table_name,ordinal_position")).rows
  const columnRows=rows=>rows.map(x=>[x.table,x.name,x.type,x.udt,x.nullable,x.default])
  for(const table of tables){const actual=cloud.columns.filter(x=>x.table===table),wanted=expected.filter(x=>x.table===table);if(JSON.stringify(columnRows(actual))!==JSON.stringify(columnRows(wanted)))differences.push({kind:'columns',table,expected:wanted,actual})}
  // PostgreSQL 18 才把 NOT NULL 加入 pg_constraint；云端17在 columns.is_nullable 中核对。
  const constraints=(await db.query("SELECT c.conrelid::regclass::text AS table,c.conname AS name,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='fitness' AND c.contype<>'n' ORDER BY c.conrelid::regclass::text,c.conname")).rows
  const constraintRows=rows=>rows.map(x=>[x.table,x.name,x.definition])
  for(const table of tables){const key='fitness.'+table,actual=cloud.constraints.filter(x=>x.table===key),wanted=constraints.filter(x=>x.table===key);if(JSON.stringify(constraintRows(actual))!==JSON.stringify(constraintRows(wanted)))differences.push({kind:'constraints',table,expected:wanted,actual})}
  for(const table of ['exempt_applications','exempt_attachments','exempt_events','analysis_personal']){
   const actual=cloud.tables.find(x=>x.name===table);assert(actual?.rls,'Cloud baseline table must retain RLS')
   const expected=(await db.query('SELECT policyname AS name,qual,with_check AS check,roles,tablename AS table,cmd AS command FROM pg_policies WHERE schemaname=$1 AND tablename=$2 ORDER BY policyname',['fitness',table])).rows
   const canonical=rows=>rows.map(x=>JSON.stringify([x.name,x.qual,x.check,x.roles,x.table,x.command])).sort()
   if(JSON.stringify(canonical(cloud.policies.filter(x=>x.table===table)))!==JSON.stringify(canonical(expected)))differences.push({kind:'policies',table})
  }
 }finally{await db.close()}
 fs.writeFileSync(path.join(folder,'baseline-differences.json'),JSON.stringify(differences,null,2)+'\n')
 const pending=sources.filter(f=>!history.some(h=>h.version===f.version))
 const assets=[];function collect(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())collect(file);else{const bytes=fs.readFileSync(file);assets.push({localPath:file,cloudPath:path.relative(path.join(root,'admin-web/dist'),file).replaceAll('\\','/'),bytes:bytes.length,sha256:hash(bytes)})}}}collect(path.join(root,'admin-web/dist'))
 const scripts=assets.filter(x=>x.cloudPath.endsWith('.js')).map(x=>fs.readFileSync(x.localPath,'utf8')).join('\n'),gateway='https://sports-project-dev-d0c0vbf2ec085-1318275899.ap-shanghai.app.tcloudbase.com'
 const manifest={date:'2026-12-06',environmentId:'sports-project-dev-d0c0vbf2ec085',region:'ap-shanghai',database:'postgres-3wcf5w26',approved:false,cloudWritesPerformed:false,historicalMigrations:history,baseline:{matching:!differences.length,differenceCount:differences.length,checkedTables:7,missingChecksums:history.filter(x=>!x.checksum).map(x=>x.version),preserveExistingOwners:true},pendingMigrations:pending.map(({sql,...v})=>({...v,creates:[...sql.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+fitness\.([a-z_]+)/g)].map(x=>x[1]),destructiveDataOperations:/\b(?:TRUNCATE|DELETE\s+FROM|DROP\s+TABLE)\b/i.test(sql)})),allMigrations:sources.map(({sql,...v})=>v),functions:['auth','appointment','checkin','fitness','admin'],hosting:assets.sort((a,b)=>(a.cloudPath==='index.html')-(b.cloudPath==='index.html')),gateway,productionBundleUsesGateway:scripts.includes(gateway),poolMax:2,tls:'verify-full',publicDatabase:false,preserveSecrets:true,miniProgram:{useLocalInDevtools:false,appId:'wx10df80d6d2eb526a',submitForReview:false},trustedWorkers:{systemTasks:'not_deployed',advice:'generator_and_analysis_pipeline_require_integration'},formalDataImport:false,fixtureImport:false}
 fs.writeFileSync(path.join(root,'docs/cloud-acceptance-release-2026-12-06.json'),JSON.stringify(manifest,null,2)+'\n')
 console.log(JSON.stringify({prepared:true,existingMigrations:history.length,pendingMigrations:pending.length,missingChecksums:manifest.baseline.missingChecksums,baselineDifferenceCount:differences.length,webFiles:assets.length,webUsesCloudGateway:manifest.productionBundleUsesGateway,cloudWrites:false}))
}
main().catch(e=>{console.error(JSON.stringify({prepared:false,code:e.code||'PREPARATION_FAILED'}));process.exitCode=1})
