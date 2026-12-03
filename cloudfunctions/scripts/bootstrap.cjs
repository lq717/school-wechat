// 首个系统管理员预录：只关联已核验的平台 UID，或调用官方平台账号管理 API。
// 不创建本地密码哈希或本地会话，不自动启用其他旧账号。
const {randomUUID}=require('node:crypto')
const {createPoolFromEnv}=require('../dist/.build/cloudfunctions/backend/config')
const {platformProviderFromEnv}=require('../dist/.build/cloudfunctions/backend/runtime')
const {schoolUsername,schoolPassword}=require('../dist/.build/cloudfunctions/backend/auth')
const {academicYear}=require('../dist/.build/cloudfunctions/backend/validation')
;(async()=>{
 const {SCHOOL_SCOPE,BOOTSTRAP_USERNAME,BOOTSTRAP_PASSWORD,BOOTSTRAP_CLOUDBASE_UID,INITIAL_ROUND_NAME,INITIAL_ACADEMIC_YEAR}=process.env
 if(!SCHOOL_SCOPE)throw new Error('missing scope')
 const role=process.env.BOOTSTRAP_ROLE||'super_administrator'
 if(!['super_administrator','administrator'].includes(role))throw new Error('invalid bootstrap role')
 const username=schoolUsername(BOOTSTRAP_USERNAME),provider=platformProviderFromEnv()
 if(!BOOTSTRAP_CLOUDBASE_UID)schoolPassword(BOOTSTRAP_PASSWORD)
 if(Boolean(INITIAL_ROUND_NAME)!==Boolean(INITIAL_ACADEMIC_YEAR))throw new Error('round configuration incomplete')
 const year=INITIAL_ACADEMIC_YEAR?academicYear(INITIAL_ACADEMIC_YEAR):null
 const pool=createPoolFromEnv(),client=await pool.connect()
 try{
   await client.query('BEGIN')
   await client.query("SELECT pg_advisory_xact_lock(hashtextextended('fitness:bootstrap',0))")
   const active=await client.query("SELECT a.id FROM fitness.accounts a JOIN fitness.admin_roles r ON r.account_id=a.id WHERE a.provider_scope=$1 AND a.cloudbase_uid IS NOT NULL AND NOT a.disabled AND r.role=$2",[SCHOOL_SCOPE,role])
   if(active.rowCount)throw new Error('administrator already configured')
   let account=(await client.query('SELECT id FROM fitness.accounts WHERE provider_scope=$1 AND subject=$2 FOR UPDATE',[SCHOOL_SCOPE,username])).rows[0]
   if(!account){
     account={id:randomUUID()}
     await client.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,disabled) VALUES($1,'cloudbase',$2,$3,true)",[account.id,SCHOOL_SCOPE,username])
   }
   await client.query('UPDATE fitness.accounts SET disabled=true WHERE id=$1',[account.id])
   await client.query("INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,$2) ON CONFLICT DO NOTHING",[account.id,role])
   await client.query('COMMIT')
   // 不在数据库事务中等待外部服务。重试沿用本地记录的同一 UID。
   let remote
   if(BOOTSTRAP_CLOUDBASE_UID){
     remote=await provider.getUser(BOOTSTRAP_CLOUDBASE_UID)
     if(remote.username!==username)throw new Error('platform username mismatch')
   }else remote=await provider.ensureUser({uid:account.id,username,password:BOOTSTRAP_PASSWORD})
   await client.query('BEGIN')
   await client.query("SELECT pg_advisory_xact_lock(hashtextextended('fitness:bootstrap',0))")
   const activated=await client.query("SELECT a.id FROM fitness.accounts a JOIN fitness.admin_roles r ON r.account_id=a.id WHERE a.provider_scope=$1 AND a.cloudbase_uid IS NOT NULL AND NOT a.disabled AND r.role=$2 AND a.id<>$3",[SCHOOL_SCOPE,role,account.id])
   if(activated.rowCount)throw new Error('another administrator configured')
   const updated=await client.query("UPDATE fitness.accounts SET provider='cloudbase',cloudbase_uid=$2,disabled=false WHERE id=$1 AND (cloudbase_uid IS NULL OR cloudbase_uid=$2)",[account.id,remote.uid])
   if(!updated.rowCount)throw new Error('existing platform mapping differs')
   if(INITIAL_ROUND_NAME){
     const existing=await client.query('SELECT id FROM fitness.test_rounds WHERE name=$1 AND academic_year_start=$2',[INITIAL_ROUND_NAME,year])
     if(!existing.rowCount)await client.query('INSERT INTO fitness.test_rounds(id,name,academic_year_start) VALUES($1,$2,$3)',[randomUUID(),INITIAL_ROUND_NAME,year])
   }
   await client.query('COMMIT')
   console.log('首个管理员的平台 UID 已关联。请移除初始化凭据配置。')
 }catch(error){await client.query('ROLLBACK');throw error}
 finally{client.release();await pool.end()}
})().catch(()=>{console.error('初始化失败：请核对平台账号、服务端权限、数据库迁移和管理员状态。');process.exitCode=1})

