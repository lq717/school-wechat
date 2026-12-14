// 固定迁移入口：忽略调用参数，不接受 SQL、文件名、连接信息或权限配置。
const fs=require('node:fs'),path=require('node:path'),tls=require('node:tls'),crypto=require('node:crypto')
const {Pool}=require('pg')
const {poolOptionsFromEnv}=require('./dist/.build/cloudfunctions/backend/config')
const {runMigrations}=require('./scripts/migration-runner.cjs')
const names=['0001_initial.sql','0002_real_backend.sql','0003_cloudbase_auth.sql','0004_backend_completion.sql','0005_backend_permissions.sql']
const fail=code=>{throw Object.assign(new Error(),{code})}
function filesFromManifest(){
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'manifest.json'),'utf8'))
 if(manifest.environmentId!=='sports-project-dev-d0c0vbf2ec085'||manifest.database!=='postgres-3wcf5w26'||JSON.stringify(manifest.files.map(f=>f.name))!==JSON.stringify(names))fail('MANIFEST_REJECTED')
 return manifest.files.map(file=>{
  const sql=fs.readFileSync(path.join(__dirname,'migrations',file.name),'utf8')
  if(crypto.createHash('sha256').update(sql.replace(/\r\n/g,'\n')).digest('hex')!==file.sha256)fail('MIGRATION_CHECKSUM_MISMATCH')
  return {name:file.name,sql,sha256:file.sha256}
 })
}
function options(role){
 const env={...process.env,DATABASE_URL:role==='sports_app'?process.env.APP_DATABASE_URL:process.env.DATABASE_URL,PG_POOL_MAX:role==='sports_app'?'2':'1'}
 const config=poolOptionsFromEnv(env),url=new URL(config.connectionString)
 if(env.NODE_ENV!=='production'||env.TCB_ENV!=='sports-project-dev-d0c0vbf2ec085'||env.PGSSLMODE!=='verify-full'||url.hostname!=='172.17.0.12'||(url.port||'5432')!=='5432'||decodeURIComponent(url.pathname.slice(1))!=='postgres-3wcf5w26'||decodeURIComponent(url.username)!==role||config.ssl?.rejectUnauthorized!==true)fail('MIGRATION_TARGET_REJECTED')
 return config
}
function verifyTls(client){
 const stream=client.connection.stream
 if(!stream.encrypted||stream.authorized!==true)fail('TLS_NOT_VERIFIED')
 const cert=stream.getPeerCertificate()
 if(tls.checkServerIdentity('172.17.0.12',cert))fail('TLS_ADDRESS_MISMATCH')
 return {authorized:true,ipMatched:true,protocol:stream.getProtocol()}
}
const identitySql=`SELECT current_database() AS database,current_user AS role,r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolbypassrls,
 has_database_privilege(current_user,current_database(),'CREATE') AS can_create_schema,
 pg_has_role(current_user,'fitness_runtime','MEMBER') AS runtime_member
 FROM pg_roles r WHERE r.rolname=current_user`
function verifyIdentity(row,role){
 if(row?.database!=='postgres-3wcf5w26'||row.role!==role||row.rolsuper||row.rolcreaterole||row.rolcreatedb||row.rolbypassrls||row.can_create_schema!==(role==='sports_migrator')||(role==='sports_app'&&!row.runtime_member))fail('ROLE_BOUNDARY_REJECTED')
}
exports.main=async()=>{
 const started=Date.now(),report={success:false,stage:'package',migrations:[],cleanup:{}}
 let migrationPool,appPool,client,appClient
 try{
  if(process.env.MIGRATION_APPROVED!=='0001-0005-fixed-manifest')fail('MIGRATION_NOT_ENABLED')
  const files=filesFromManifest()
  migrationPool=new Pool(options('sports_migrator'));appPool=new Pool(options('sports_app'))
  const poolError=()=>{report.backgroundPoolError=true}
  migrationPool.on('error',poolError);appPool.on('error',poolError)
  report.stage='migration_login';client=await migrationPool.connect();report.migrationTls=verifyTls(client)
  report.migrationIdentity=(await client.query(identitySql)).rows[0];verifyIdentity(report.migrationIdentity,'sports_migrator')
  report.stage='runtime_login';appClient=await appPool.connect();report.runtimeTls=verifyTls(appClient)
  report.runtimeIdentity=(await appClient.query(identitySql)).rows[0];verifyIdentity(report.runtimeIdentity,'sports_app')
  appClient.release();appClient=null
  report.stage='schema_precheck'
  const existing=(await client.query("SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname='fitness'")).rows[0]
  if(existing&&existing.owner!=='sports_migrator')fail('SCHEMA_OWNER_REJECTED')
  report.stage='migrate';await runMigrations(client,files)
  report.stage='verify_history'
  report.migrations=(await client.query('SELECT version,checksum FROM fitness.schema_migrations ORDER BY version')).rows
  if(report.migrations.length!==5||report.migrations.some((r,i)=>r.version!==files[i].name.replace(/\.sql$/,'')||r.checksum!==files[i].sha256))fail('MIGRATION_HISTORY_REJECTED')
  report.tables=(await client.query("SELECT c.relname AS name,pg_get_userbyid(c.relowner) AS owner,c.relrowsecurity AS rls FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='fitness' AND c.relkind='r' ORDER BY c.relname")).rows
  if(!report.tables.length||report.tables.some(t=>t.owner!=='sports_migrator'||!t.rls))fail('TABLE_BOUNDARY_REJECTED')
  report.stage='runtime_permissions';appClient=await appPool.connect();verifyTls(appClient)
  const permissions=(await appClient.query(`SELECT
   (has_table_privilege(current_user,'fitness.bookings','SELECT') AND
    has_table_privilege(current_user,'fitness.bookings','INSERT') AND
    has_table_privilege(current_user,'fitness.bookings','UPDATE') AND
    has_table_privilege(current_user,'fitness.bookings','DELETE')) AS bookings_access,
   has_table_privilege(current_user,'fitness.schema_migrations','SELECT') AS migration_read,
   has_table_privilege(current_user,'fitness.schema_migrations','UPDATE') AS migration_write,
   has_table_privilege(current_user,'fitness.password_credentials','SELECT') AS legacy_password_read,
   has_table_privilege(current_user,'fitness.account_sessions','SELECT') AS legacy_session_read,
   has_schema_privilege(current_user,'fitness','CREATE') AS schema_create,
   has_schema_privilege(current_user,'auth','USAGE') AS auth_usage,
   has_schema_privilege(current_user,'storage','USAGE') AS storage_usage`)).rows[0]
  report.runtimePermissions=permissions
  if(!permissions.bookings_access||Object.entries(permissions).some(([k,v])=>k!=='bookings_access'&&v))fail('RUNTIME_PERMISSIONS_REJECTED')
  report.runtimeRead=(await appClient.query('SELECT count(*)::integer AS booking_count FROM fitness.bookings')).rows[0]
  // 检查实际拒绝，不执行破坏性写入。
  try{await appClient.query('SELECT version FROM fitness.schema_migrations LIMIT 1');fail('RUNTIME_HISTORY_EXPOSED')}
  catch(error){if(error.code!=='42501')throw error;report.runtimeHistoryDenied=true}
  report.success=true;report.stage='complete'
 }catch(error){
  report.errorCode=typeof error.code==='string'&&/^[a-zA-Z0-9_.]{1,100}$/.test(error.code)?error.code:'MIGRATION_FAILED'
  if(client){try{await client.query('ROLLBACK')}catch{}}
 }finally{
  if(appClient)appClient.release();if(client)client.release()
  if(appPool)await appPool.end();if(migrationPool)await migrationPool.end()
  report.cleanup={clientsReleased:true,poolsEnded:true,migrationConnections:migrationPool?.totalCount||0,runtimeConnections:appPool?.totalCount||0}
  report.durationMs=Date.now()-started
 }
 return report
}
