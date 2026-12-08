import {randomUUID} from 'node:crypto'
import {transaction,type SqlPool} from './sql'
import {studentId,type Actor} from './models'
import {object,uuid,integer,text,bad} from './validation'
import {BusinessError} from '../core/errors'
import {scopeOf} from './system-events'
import {requireCollege} from './access'

export function acceptanceWorkflows(pool:SqlPool){return async(actor:Actor,action:string,input:unknown)=>{
 const q=object(input)
 if(['getAlertFollowupPage','addAlertFollowup'].includes(action)){
  if(!['school','college'].includes(actor.access?.level||''))throw new BusinessError('FORBIDDEN','当前身份不能处理预警')
  const college=actor.access?.level==='college'?requireCollege(actor):'',id=uuid(q.id)
  return transaction(pool,async c=>{
   const scope=await scopeOf(c,actor.accountId)
   const row=(await c.query(`SELECT h.* FROM fitness.health_alerts h WHERE h.id=$1 AND h.scope=$2
    AND ($3='' OR h.college=$3) AND ($3='' OR h.student_id IS NULL OR EXISTS(SELECT 1 FROM fitness.students s WHERE s.id=h.student_id AND s.college=$3)) FOR UPDATE`,[id,scope,college])).rows[0]
   if(!row||(college&&row.kind!=='exempt_cluster'&&!actor.access?.permissions.includes('reports.view')))throw new BusinessError('NOT_FOUND','预警不存在或不在权限范围')
   const latest=(await c.query('SELECT id FROM fitness.alert_followups WHERE alert_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[id])).rows[0]?.id||null
   if(action==='addAlertFollowup'){
    if((q.previousId||null)!==latest)throw new BusinessError('VERSION_CONFLICT','已有新的跟进记录，请刷新')
    const status=text(q.status),note=text(q.note,2000);if(!['processing','resolved'].includes(status)||note.length<2)bad('请填写处理结果')
    await c.query('INSERT INTO fitness.alert_followups(id,alert_id,actor_id,status,note) VALUES($1,$2,$3,$4,$5)',[randomUUID(),id,actor.accountId,status,note])
    await c.query("INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES($1,$2,'alert_followup',$3)",[randomUUID(),actor.accountId,id]);return {saved:true}
   }
   const page=integer(q.page,1,100000),size=integer(q.pageSize,1,100)
   return {latestId:latest,total:Number((await c.query('SELECT count(*) AS n FROM fitness.alert_followups WHERE alert_id=$1',[id])).rows[0].n),items:(await c.query('SELECT f.id,f.status,f.note,f.created_at,a.subject AS handler FROM fitness.alert_followups f JOIN fitness.accounts a ON a.id=f.actor_id WHERE alert_id=$1 ORDER BY created_at DESC,f.id DESC LIMIT $2 OFFSET $3',[id,size,(page-1)*size])).rows}
  })
 }
 if(actor.roles.length)throw new BusinessError('FORBIDDEN','请使用学生身份记录执行情况')
 const person=studentId(actor),reportId=uuid(q.reportId),week=integer(q.week,1,52)
 return transaction(pool,async c=>{
  // Pin publication/report/config while saving; a regenerated plan cannot receive an old form.
  const report=(await c.query(`SELECT f.id,f.version,b.published_at,cfg.version AS config_version FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id CROSS JOIN fitness.ai_settings cfg WHERE f.id=$1 AND f.student_id=$2 AND b.published FOR SHARE OF f,b,cfg`,[reportId,person])).rows[0]
  if(!report)throw new BusinessError('NOT_FOUND','成绩不存在或尚未发布')
  const job=(await c.query("SELECT id,advice FROM fitness.advice_jobs WHERE report_id=$1 AND report_version=$2 AND config_version=$3 AND published_at=$4 AND status='ready'",[reportId,report.version,report.config_version,report.published_at])).rows[0]
  const advice=job?.advice as {weeks?:{week:number}[]}|undefined
  if(!job||!advice?.weeks?.some(w=>w.week===week))throw new BusinessError('NOT_FOUND','该周训练计划尚未生成')
  if(action==='getAdviceWeekLog')return (await c.query('SELECT completed,note,version FROM fitness.advice_week_logs WHERE student_id=$1 AND job_id=$2 AND week=$3',[person,job.id,week])).rows[0]||{completed:false,note:'',version:0}
  if(action!=='saveAdviceWeekLog')bad()
  if(uuid(q.planId)!==job.id)throw new BusinessError('VERSION_CONFLICT','训练计划已更新，请刷新后重新记录')
  if(typeof q.completed!=='boolean')bad()
  const note=q.note===''?'':text(q.note,1000),version=integer(q.version,0)
  const changed=await c.query(`INSERT INTO fitness.advice_week_logs(student_id,job_id,week,completed,note) SELECT $1,$2,$3,$4,$5 WHERE $6=0
   ON CONFLICT(student_id,job_id,week) DO NOTHING RETURNING version`,[person,job.id,week,q.completed,note,version])
  if(!changed.rows.length&&!(await c.query('UPDATE fitness.advice_week_logs SET completed=$4,note=$5,version=version+1,updated_at=clock_timestamp() WHERE student_id=$1 AND job_id=$2 AND week=$3 AND version=$6 RETURNING version',[person,job.id,week,q.completed,note,version])).rows.length)throw new BusinessError('VERSION_CONFLICT','执行记录已更新，请重新加载')
  return {saved:true}
 })
}}
