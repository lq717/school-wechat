// 默认不连接。只有获得用户对实际云端测试的授权后，才可传 --connect。
// 复用业务 pg.Pool 工厂，不加载业务入口、不迁移、不初始化账号。
const SQL = `SELECT 1 AS ok, current_database() AS database_name,
 current_user AS role_name, version() AS version,
 current_setting('max_connections') AS max_connections,
 current_setting('statement_timeout') AS statement_timeout,
 current_setting('lock_timeout') AS lock_timeout,
 current_setting('idle_in_transaction_session_timeout') AS idle_transaction_timeout,
 has_database_privilege(current_user,current_database(),'CONNECT') AS can_connect,
 has_database_privilege(current_user,current_database(),'CREATE') AS can_create_schema,
 (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS backend_ssl,
 (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS role_superuser,
 (SELECT rolcreaterole FROM pg_roles WHERE rolname=current_user) AS role_can_manage_roles,
 (SELECT rolbypassrls FROM pg_roles WHERE rolname=current_user) AS role_bypass_rls`

async function runSelect(env=process.env) {
  const {poolOptionsFromEnv,createPoolFromEnv}=require('../dist/.build/cloudfunctions/backend/config')
  const options=poolOptionsFromEnv(env)
  const url=new URL(options.connectionString)
  if(env.NODE_ENV!=='production'||env.PGSSLMODE!=='verify-full'||options.max!==2||
     !options.ssl||options.ssl.rejectUnauthorized!==true||
     url.hostname!=='172.17.0.12'||Number(url.port||5432)!==5432||
     decodeURIComponent(url.pathname.slice(1))!=='postgres-3wcf5w26') {
    throw Object.assign(new Error('连接检查配置不满足已确认目标及安全要求'),{code:'PROBE_CONFIG_REJECTED'})
  }
  // 工厂读取 process.env，禁止传入与实际进程不同的配置去验证后再连接。
  if(env!==process.env)throw Object.assign(new Error('须使用实际进程环境'),{code:'PROBE_CONFIG_REJECTED'})
  const pool=createPoolFromEnv()
  let client,report
  const connectedAt=Date.now()
  try {
    client=await pool.connect()
    const connectionDurationMs=Date.now()-connectedAt
    const stream=client.connection.stream
    if(!stream.encrypted||stream.authorized!==true) {
      throw Object.assign(new Error('TLS 未通过验证'),{code:'PROBE_TLS_REJECTED'})
    }
    const result=await client.query(SQL)
    const certificate=stream.getPeerCertificate()
    report={success:true,readOnly:true,...result.rows[0],connectionDurationMs,
      configured:{poolMax:options.max,connectionTimeoutMs:options.connectionTimeoutMillis,
        statementTimeoutMs:options.statement_timeout,lockTimeoutMs:options.lock_timeout,
        idleTransactionTimeoutMs:options.idle_in_transaction_session_timeout},
      client_tls:{encrypted:true,authorized:true,protocol:stream.getProtocol(),
        certificateFingerprint256:certificate.fingerprint256,validTo:certificate.valid_to}}
    return report
  } finally {
    if(client)client.release()
    await pool.end()
    if(report)report.cleanup={clientReleased:true,poolEnded:true,total:pool.totalCount,
      idle:pool.idleCount,waiting:pool.waitingCount}
  }
}
exports.runSelect=runSelect
if(require.main===module) {
  if(!process.argv.includes('--connect')) {
    console.log('未连接数据库。此脚本仅在用户批准实际测试后使用 --connect；目标为 172.17.0.12:5432，TLS verify-full，pool max=2，仅 SELECT。')
  } else {
    runSelect().then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{
      const code=typeof error.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(error.code)?error.code:'PROBE_FAILED'
      console.error(JSON.stringify({success:false,code,hint:'检查私网、账号和证书；不自动降级 TLS，不输出连接串、错误原文或密码'}))
      process.exitCode=1
    })
  }
}
