import {expireBookings,transaction,type SqlPool,type SqlClient} from './sql'
import {emitSystemNotice,studentReceivers} from './system-events'
import {detectHealthAlerts} from './health-alerts'

export async function notifySessionOpen(c:SqlClient,id:string,actorId:string){
 const s=(await c.query(`SELECT *,coalesce(booking_open_at,created_at)::text AS opening FROM fitness.sessions WHERE id=$1 AND state='open'
 AND coalesce(booking_open_at,created_at)<=clock_timestamp() AND booking_deadline>clock_timestamp() AND end_at>clock_timestamp()`,[id])).rows[0]
 if(!s)return
 await emitSystemNotice(c,{actorId,key:'session-open:'+id+':'+String(s.opening||s.created_at),kind:'booking',title:'体测预约已开放',body:String(s.title)+'的预约窗口已开放，请在截止前选择合适时段。',destination:{page:'sessions'},recipientSql:`SELECT b.account_id FROM fitness.student_bindings b JOIN fitness.students p ON p.id=b.student_id
 WHERE b.revoked_at IS NULL AND (cardinality($1::int[])=0 OR p.college_year=ANY($1::int[]))
 AND (NOT EXISTS(SELECT 1 FROM fitness.session_colleges WHERE session_id=$2) OR p.college IN (SELECT c.name FROM fitness.colleges c JOIN fitness.session_colleges x ON x.college_id=c.id WHERE x.session_id=$2))
 AND NOT EXISTS(SELECT 1 FROM fitness.exempt_applications e WHERE e.student_id=p.id AND e.round_id=$3 AND e.status='approved')`,values:[s.college_years,id,s.round_id]})
}
// Trusted entry for local and production schedulers; no public unauthenticated action.
export async function runSystemTasks(pool:SqlPool,scope:string){
 const expiredBookings=await transaction(pool,c=>expireBookings(c))
 return transaction(pool,async c=>{
  const lock=(await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS admitted',['system-tasks:'+scope])).rows[0]
  if(!lock.admitted)return {busy:true,expiredBookings}
  const actor=(await c.query("SELECT a.id FROM fitness.accounts a JOIN fitness.admin_roles r ON r.account_id=a.id WHERE a.provider_scope=$1 AND NOT a.disabled AND r.role IN ('administrator','super_administrator') ORDER BY CASE WHEN r.role='administrator' THEN 0 ELSE 1 END,a.id LIMIT 1",[scope])).rows[0]
  if(!actor)return {skipped:true,expiredBookings}
  const actorId=String(actor.id)
  const sessions=(await c.query("SELECT id FROM fitness.sessions WHERE state='open' AND coalesce(booking_open_at,created_at)<=clock_timestamp() AND booking_deadline>clock_timestamp() AND end_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM fitness.automation_events e WHERE e.scope=$1 AND e.event_key='session-open:'||fitness.sessions.id::text||':'||coalesce(booking_open_at::text,created_at::text)) ORDER BY start_at,id LIMIT 100",[scope])).rows
  for(const s of sessions)await notifySessionOpen(c,String(s.id),actorId)
  const alerts=await detectHealthAlerts(c,actorId)
  // Also recovers ready prescriptions generated before the event hook was enabled.
  const ready=(await c.query(`SELECT j.id,j.report_id,f.student_id FROM fitness.advice_jobs j JOIN fitness.fitness_reports f ON f.id=j.report_id JOIN fitness.result_batches b ON b.id=f.batch_id CROSS JOIN fitness.ai_settings cfg
   WHERE j.status='ready' AND b.published AND cfg.enabled AND j.config_version=cfg.version AND j.report_version=f.version AND j.published_at=b.published_at
   AND NOT EXISTS(SELECT 1 FROM fitness.automation_events e WHERE e.scope=$1 AND e.event_key='advice:'||j.id::text) ORDER BY j.generated_at,j.id LIMIT 100`,[scope])).rows
  for(const j of ready)await emitSystemNotice(c,{actorId,key:'advice:'+j.id,kind:'advice',title:'个人提升建议已更新',body:'本次体测的个人提升建议已生成，可在成绩页面查看。',destination:{page:'advice',reportId:String(j.report_id),studentId:String(j.student_id)},recipientSql:studentReceivers,values:[j.student_id]})
  return {sessions:sessions.length,alerts,advice:ready.length,expiredBookings}
 })
}
