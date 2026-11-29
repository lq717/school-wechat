import { Pool, type PoolConfig } from 'pg'
import { readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { BusinessError } from '../core/errors'
import { diagnostic } from '../core/diagnostics'
const invalid=(message:string):never=>{throw new BusinessError('BACKEND_NOT_CONFIGURED',message)}
export function isPrivateAddress(host:string):boolean {
  if(isIP(host)===4){
    const [a,b]=host.split('.').map(Number)
    return a===10 || (a===172&&b>=16&&b<=31) || (a===192&&b===168)
  }
  return isIP(host)===6 && /^f[cd]/i.test(host)
}
export function poolOptionsFromEnv(env:NodeJS.ProcessEnv=process.env):PoolConfig {
  if(env.PG_TENANT_TYPE!=='DEDICATED')invalid('方案 B 要求已核验的 DEDICATED 实例，当前配置不能启用 TCP 数据源')
  if (!env.DATABASE_URL) invalid('尚未配置 DATABASE_URL')
  let url:URL
  try{url=new URL(env.DATABASE_URL!)}catch{ return invalid('DATABASE_URL 格式无效') }
  if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname||!url.username||!url.password||url.pathname==='/')invalid('数据库连接信息不完整')
  const host=url.hostname.replace(/^\[|\]$/g,'')
  const local=env.NODE_ENV!=='production'&&env.PG_ALLOW_LOCALHOST==='true'&&['localhost','127.0.0.1','::1'].includes(host)
  if((isIP(host)&&!isPrivateAddress(host)&&!local)||host==='localhost'&&!local)invalid('只允许数据库内网地址；本地测试须显式允许 localhost')
  if(url.searchParams.has('options'))invalid('连接串不得覆盖数据库会话安全参数')
  for (const name of ['sslmode','sslcert','sslkey','sslrootcert']) url.searchParams.delete(name)
  if(url.searchParams.size)invalid('连接参数须通过专用环境变量设置，连接串不接受额外参数')
  const mode=env.PGSSLMODE||'verify-full'
  if(mode!=='verify-full'&&!(mode==='disable'&&local))invalid('云端数据库必须启用 TLS 并校验服务器证书')
  function number(name:string,fallback:number,max:number){
    const raw=env[name];if(raw===undefined||raw==='')return fallback
    if(!/^\d+$/.test(raw)||Number(raw)<1||Number(raw)>max)invalid(name+' 配置无效')
    return Number(raw)
  }
  let ca:string|undefined
  if(env.PGSSLROOTCERT){try{ca=readFileSync(env.PGSSLROOTCERT,'utf8')}catch{return invalid('无法读取数据库 CA 证书')}}
  return {
    connectionString: url.toString(),
    max:number('PG_POOL_MAX',2,20),
    idleTimeoutMillis:number('PG_IDLE_TIMEOUT_MS',10000,300000),
    connectionTimeoutMillis:number('PG_CONNECTION_TIMEOUT_MS',5000,60000),
    statement_timeout:number('PG_STATEMENT_TIMEOUT_MS',10000,900000),
    lock_timeout:number('PG_LOCK_TIMEOUT_MS',3000,60000),
    idle_in_transaction_session_timeout:number('PG_IDLE_IN_TRANSACTION_TIMEOUT_MS',15000,900000),
    application_name:env.PG_APPLICATION_NAME||'sports-backend',
    ssl: mode === 'disable' ? false : {
      rejectUnauthorized: true, ...(ca?{ca}:{}),
      ...(env.PG_TLS_SERVERNAME?{servername:env.PG_TLS_SERVERNAME}:{}),
    },
  }
}
export function createPoolFromEnv() {
  const pool = new Pool(poolOptionsFromEnv())
  pool.on('error', error => diagnostic('database_pool_error',error))
  return pool
}
