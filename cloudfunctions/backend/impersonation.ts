import {randomUUID} from 'node:crypto'
import {BusinessError} from '../core/errors'
import {read,transaction,type SqlPool,type SqlClient} from './sql'
import {uuid} from './validation'
import type {Actor} from './models'
import {loadAccess} from './access'
const reads:Record<string,string[]>={auth:['getStudent','getSession','getAdminContact'],appointment:['getExemptRounds','getMyExemptions','getSlotBrowser','getBookingPage','getSlots','getSlot','getBookings','getBooking'],fitness:['getAdviceStatus','getMyComparison','getMyAnalysis','getMyAdvice','getReportPage','getReports','getReport'],checkin:['getSessions','getBookingPage','findCredential'],admin:['getStudentScorePage','getStudentScoreDetail','getStudentScoreBatchPage','getStudentScoreClassPage','getAiSettings','getCollegeClassPage','getExemptionPage','getExemptionDetail','getCollegeOverview','getCollegeReportPage','getSessionOptionPage','getWorkbenchPage','getOverview','getSessions','getSession','getBookingPage','findCredential','getStudents','getStudentPage','getSessionPage','getResultBatch','getResultBatchPage','getResultBatches','getRounds','getReportRevisions']}
export function createImpersonation(pool:SqlPool,scope:string){
 const guard=(actor:Actor)=>{if(!actor.roles.includes('super_administrator'))throw new BusinessError('FORBIDDEN','只有超级管理员可以代入账号')}
 async function target(c:SqlClient,id:string):Promise<Actor>{
  const r=(await c.query('SELECT a.id,b.student_id FROM fitness.accounts a LEFT JOIN fitness.student_bindings b ON b.account_id=a.id AND b.revoked_at IS NULL WHERE a.id=$1 AND a.provider_scope=$2 AND NOT a.disabled',[id,scope])).rows[0]
  if(!r)throw new BusinessError('FORBIDDEN','账号不存在或已停用')
  const roles=(await c.query('SELECT role FROM fitness.admin_roles WHERE account_id=$1',[id])).rows.map(x=>String(x.role))
  const actor:Actor={accountId:id,studentId:r.student_id?String(r.student_id):undefined,roles}
  actor.access=await loadAccess(c,actor)
  return actor
 }
 return {
  async start(owner:Actor,value:unknown){guard(owner);const id=uuid(value);if(id===owner.accountId)throw new BusinessError('INVALID_ARGUMENT','无需代入自己的账号')
   return transaction(pool,async c=>{const actor=await target(c,id),eventId=randomUUID();const row=(await c.query("INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES($1,$2,'impersonation_start',$3) RETURNING occurred_at",[eventId,owner.accountId,id])).rows[0];const account=(await c.query('SELECT subject FROM fitness.accounts WHERE id=$1',[id])).rows[0];return {id:eventId,username:String(account.subject),roles:actor.roles,student:!!actor.studentId,expiresAt:Date.parse(String(row.occurred_at))+30*60000}})
  },
  async resolve(owner:Actor,value:unknown,group:string,action:string){guard(owner);const id=uuid(value)
   if(!reads[group]?.includes(action))throw new BusinessError('FORBIDDEN','代入查看为只读模式，请退出代入后操作')
   return read(pool,async c=>{const e=(await c.query("SELECT target_id FROM fitness.admin_events e WHERE e.id=$1 AND e.actor_id=$2 AND e.action='impersonation_start' AND e.occurred_at>clock_timestamp()-interval '30 minutes' AND NOT EXISTS(SELECT 1 FROM fitness.admin_events x WHERE x.action='impersonation_end' AND x.target_id=e.id)",[id,owner.accountId])).rows[0];if(!e)throw new BusinessError('FORBIDDEN','代入已结束或过期，请退出后重新选择');return target(c,String(e.target_id))})
  },
  async end(owner:Actor,value:unknown){guard(owner);const id=uuid(value);return transaction(pool,async c=>{const e=(await c.query("SELECT id FROM fitness.admin_events WHERE id=$1 AND actor_id=$2 AND action='impersonation_start' FOR UPDATE",[id,owner.accountId])).rows[0];if(!e)throw new BusinessError('FORBIDDEN','无权结束该代入');await c.query("INSERT INTO fitness.admin_events(id,actor_id,action,target_id) SELECT $1,$2,'impersonation_end',$3 WHERE NOT EXISTS(SELECT 1 FROM fitness.admin_events WHERE action='impersonation_end' AND target_id=$3)",[randomUUID(),owner.accountId,id]);return null})}
 }
}
