import { integer, object } from './validation'
import type { SqlClient } from './sql'
import type { CleanupCounts } from '../../shared/administration'

// 调用方开启事务；锁住预览，避免与 confirmImport 同时删除同一任务。
export async function cleanupExpired(c:SqlClient,input:unknown):Promise<CleanupCounts>{
  const q=object(input),limit=q.limit===undefined?100:integer(q.limit,1,500)
  const jobs=(await c.query("SELECT id FROM fitness.import_jobs WHERE state<>'committed' AND expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT $1 FOR UPDATE SKIP LOCKED",[limit])).rows.map(r=>r.id)
  let importRows=0
  if(jobs.length){
    importRows=(await c.query('DELETE FROM fitness.import_rows WHERE job_id=ANY($1::uuid[])',[jobs])).rowCount||0
    await c.query('DELETE FROM fitness.import_jobs WHERE id=ANY($1::uuid[])',[jobs])
  }
  const requests=await c.query('WITH expired AS (SELECT account_id,operation,request_id FROM fitness.idempotency_requests WHERE expires_at<=clock_timestamp() ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED) DELETE FROM fitness.idempotency_requests r USING expired e WHERE r.account_id=e.account_id AND r.operation=e.operation AND r.request_id=e.request_id',[limit])
  return {importJobs:jobs.length,importRows,idempotencyRequests:requests.rowCount||0}
}
