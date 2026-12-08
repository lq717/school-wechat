// 仅显式执行。旧响应加密与行锁同一事务，不在日志输出响应或凭证。
const {createPoolFromEnv}=require('../dist/.build/cloudfunctions/backend/config')
const {createCrypto}=require('../dist/.build/cloudfunctions/backend/crypto')
async function encryptLegacy(client,cipher){
  const rows=(await client.query("SELECT account_id,operation,request_id,response FROM fitness.idempotency_requests WHERE NOT (response ? 'encrypted') FOR UPDATE")).rows
  for(const row of rows)await client.query('UPDATE fitness.idempotency_requests SET response=$4 WHERE account_id=$1 AND operation=$2 AND request_id=$3',
    [row.account_id,row.operation,row.request_id,JSON.stringify({encrypted:cipher.seal(JSON.stringify(row.response))})])
  return rows.length
}
exports.encryptLegacy=encryptLegacy
if(require.main===module)(async()=>{
 const cipher=createCrypto(process.env.CREDENTIAL_KEY||'')
 const pool=createPoolFromEnv(),client=await pool.connect()
 try{await client.query('BEGIN');const count=await encryptLegacy(client,cipher);await client.query('COMMIT');console.log('已加密历史幂等记录：'+count)}
 catch(error){await client.query('ROLLBACK');throw error}
 finally{client.release();await pool.end()}
})().catch(()=>{console.error('历史幂等记录加密失败，请核对迁移与密钥');process.exitCode=1})
