// 仅接受服务端随机调用令牌；不接受SQL或数据库参数，清单与批准指纹绑定。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),tls=require('node:tls')
const {Pool}=require('pg'),{poolOptionsFromEnv}=require('./_compiled/cloudfunctions/backend/config'),{runMigrations}=require('./migration-runner.cjs')
const digest=x=>crypto.createHash('sha256').update(x).digest('hex')
const fail=code=>{throw Object.assign(new Error(),{code})}
exports.main=async(event)=>{
 const report={success:false,stage:'approval'},started=Date.now();let pool,client
 try{
  const key=process.env.MIGRATION_INVOKE_TOKEN,supplied=event?.serviceToken
  if(typeof key!=='string'||!(/^[a-f0-9]{64}$/).test(key)||typeof supplied!=='string'||!(/^[a-f0-9]{64}$/).test(supplied)||!crypto.timingSafeEqual(Buffer.from(key),Buffer.from(supplied)))fail('FORBIDDEN')
  const manifestBytes=fs.readFileSync(path.join(__dirname,'manifest.json')),manifest=JSON.parse(manifestBytes)
  if(process.env.MIGRATION_APPROVED!==digest(manifestBytes)||manifest.environmentId!=='sports-project-dev-d0c0vbf2ec085'||manifest.database!=='postgres-3wcf5w26')fail('MIGRATION_NOT_APPROVED')
  const options=poolOptionsFromEnv(process.env),url=new URL(options.connectionString)
  if(url.hostname!=='172.17.0.12'||url.port!=='5432'||url.username!=='sports_migrator'||decodeURIComponent(url.pathname.slice(1))!==manifest.database||options.max!==1||options.ssl?.rejectUnauthorized!==true)fail('MIGRATION_TARGET_REJECTED')
  const files=manifest.files.map(f=>{const sql=fs.readFileSync(path.join(__dirname,'migrations',f.name),'utf8');if(digest(sql.replace(/\r\n/g,'\n'))!==f.sha256)fail('MIGRATION_SOURCE_DRIFT');return{name:f.name,sql}})
  pool=new Pool(options);pool.on('error',()=>{report.poolError=true});report.stage='verified_tls';client=await pool.connect()
  const stream=client.connection.stream;if(!stream.encrypted||stream.authorized!==true||tls.checkServerIdentity('172.17.0.12',stream.getPeerCertificate()))fail('TLS_VERIFICATION_FAILED')
  const identity=(await client.query('SELECT current_database() AS database,current_user AS role')).rows[0]
  if(identity.database!==manifest.database||identity.role!=='sports_migrator')fail('MIGRATION_IDENTITY_REJECTED')
  report.stage='history';const before=(await client.query('SELECT version,checksum FROM fitness.schema_migrations ORDER BY version')).rows
  for(const row of before){const file=manifest.files.find(f=>f.version===row.version);if(!file||(row.checksum&&row.checksum!==file.sha256)||(!row.checksum&&!manifest.adoptVersions.includes(row.version)))fail('MIGRATION_HISTORY_DRIFT')}
  if(before.some(r=>!r.checksum)){
   report.stage='baseline';const tables=manifest.baseline.tables
   // 既有免测表归另一所有者；pg_catalog元数据无需扩大迁移账号的业务表权限。
   const columns=(await client.query("SELECT c.relname AS table_name,a.attname AS column_name,CASE WHEN t.typcategory='A' THEN 'ARRAY' ELSE format_type(a.atttypid,NULL) END AS data_type,t.typname AS udt_name,CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,pg_get_expr(d.adbin,d.adrelid) AS column_default FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_type t ON t.oid=a.atttypid LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='fitness' AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum",[tables])).rows.map(x=>[x.table_name,x.column_name,x.data_type,x.udt_name,x.is_nullable,x.column_default])
   const constraints=(await client.query("SELECT c.conrelid::regclass::text AS table,c.conname AS name,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace JOIN pg_class t ON t.oid=c.conrelid WHERE n.nspname='fitness' AND t.relname=ANY($1::text[]) ORDER BY c.conrelid::regclass::text,c.conname",[tables])).rows.map(x=>[x.table,x.name,x.definition])
   if(JSON.stringify(columns)!==JSON.stringify(manifest.baseline.columns)||JSON.stringify(constraints)!==JSON.stringify(manifest.baseline.constraints))fail('BASELINE_SCHEMA_DRIFT')
  }
  report.rolesBefore=(await client.query("SELECT account_id,role FROM fitness.admin_roles WHERE account_id IN (SELECT account_id FROM fitness.admin_roles WHERE role='super_administrator') ORDER BY account_id,role")).rows
  report.stage='migrate';await runMigrations(client,files,{adoptExisting:true})
  report.stage='readback';const after=(await client.query('SELECT version,checksum FROM fitness.schema_migrations ORDER BY version')).rows
  if(after.length!==manifest.files.length||after.some(r=>r.checksum!==manifest.files.find(f=>f.version===r.version)?.sha256))fail('MIGRATION_READBACK_FAILED')
  report.history=after;report.newMigrations=after.length-before.length;report.tls={authorized:true,ipMatched:true,protocol:stream.getProtocol()};report.success=true;report.stage='complete'
 }catch(e){report.errorCode=/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:'MIGRATION_FAILED'}
 finally{if(client)client.release();if(pool)await pool.end();report.durationMs=Date.now()-started;report.poolsEnded=!pool||pool.totalCount===0}
 return report
}
