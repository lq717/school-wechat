import {emitSystemNotice,studentReceivers} from './system-events'
import {randomUUID} from 'node:crypto'
import {read,transaction,type SqlPool,type Row} from './sql'
import {settings} from './advice-settings'
import {object,text,bad} from './validation'
import type {AiSettings} from '../../shared/ai-settings'
import type {MyAdvice} from '../../miniprogram/models/analysis'

// 服务端适配器只生成文案。分数、训练动作和训练量来自版本匹配的规则方案。
export type AdviceGenerator=(input:{config:AiSettings;baseline:MyAdvice})=>Promise<unknown>
export function mergeNarrative(baseline:MyAdvice,input:unknown):MyAdvice{
 const q=object(input),summary=text(q.summary,120),note=text(q.note,500),reasons=object(q.reasons)
 if(!Array.isArray(q.weeklyNotes)||q.weeklyNotes.length!==baseline.weeks.length)bad('每周提示与训练模板不一致')
 const notes=q.weeklyNotes.map(v=>text(v,200))
 const priorities=[...baseline.shorts,...baseline.weaks]
 if(Object.keys(reasons).some(key=>!priorities.some(p=>p.item===key)))bad('建议包含未知项目')
 const withReason=(list:MyAdvice['shorts'])=>list.map(p=>({...p,reason:reasons[p.item]===undefined?'':text(reasons[p.item],200)}))
 return {...baseline,summary,note,shorts:withReason(baseline.shorts),weaks:withReason(baseline.weaks),
  weeks:baseline.weeks.map((week,index)=>({...week,stageNote:notes[index]}))}
}

// 只供受信任的后台定时进程调用，不注册为学生/管理员可调用的 action。
// 每轮最多20份，持久化租约和重试次数；不依赖学生打开页面。
export async function processAdviceJobs(pool:SqlPool,generate:AdviceGenerator){
 const config=await read(pool,async c=>settings((await c.query('SELECT * FROM fitness.ai_settings WHERE id=true')).rows[0]))
 if(!config.enabled)return {processed:0,completed:0}
 await transaction(pool,async c=>{
  const rows=(await c.query(`SELECT f.id,f.version,b.published_at,
   greatest(f.updated_at,b.published_at)+$2*interval '1 hour' AS due_at
   FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id
   WHERE b.published AND f.source='import' AND f.total_score IS NOT NULL
   AND greatest(f.updated_at,b.published_at)+$2*interval '1 hour'<=clock_timestamp()
   AND NOT EXISTS(SELECT 1 FROM fitness.advice_jobs j WHERE j.report_id=f.id AND j.report_version=f.version
    AND j.config_version=$1 AND j.published_at=b.published_at)
   ORDER BY b.published_at,f.id LIMIT 20`,[config.version,config.delayHours])).rows
  for(const r of rows)await c.query(`INSERT INTO fitness.advice_jobs(id,report_id,report_version,config_version,published_at,due_at)
   VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[randomUUID(),r.id,r.version,config.version,r.published_at,r.due_at])
  await c.query("UPDATE fitness.advice_jobs SET status='failed',lease_id=NULL WHERE status='generating' AND lease_until<=clock_timestamp()")
 })
 let processed=0,completed=0
 for(let n=0;n<20;n++){
  const claim=await transaction<(Row & {lease:string})|null>(pool,async c=>{
   const row=(await c.query(`SELECT j.* FROM fitness.advice_jobs j JOIN fitness.fitness_reports f ON f.id=j.report_id
    JOIN fitness.result_batches b ON b.id=f.batch_id CROSS JOIN fitness.ai_settings cfg
    WHERE cfg.enabled AND cfg.version=$1 AND j.config_version=cfg.version AND j.report_version=f.version
    AND b.published AND j.published_at=b.published_at AND f.source='import' AND f.total_score IS NOT NULL
    AND j.status IN ('queued','failed') AND j.attempts<$2 AND j.due_at<=clock_timestamp()
    AND j.next_attempt_at<=clock_timestamp() ORDER BY j.due_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED`,[config.version,config.maxRetries+1])).rows[0]
   if(!row)return null
   const lease=randomUUID()
   await c.query("UPDATE fitness.advice_jobs SET status='generating',attempts=attempts+1,lease_id=$2,lease_until=clock_timestamp()+$3*interval '1 second' WHERE id=$1",[row.id,lease,config.timeoutSeconds+60])
   return {id:String(row.id),report_id:String(row.report_id),report_version:Number(row.report_version),lease}
  })
  if(!claim)break
  processed++
  try{
   const baseline=await read(pool,async c=>{
    const row=(await c.query('SELECT payload FROM fitness.analysis_personal WHERE report_id=$1',[claim.report_id])).rows[0]
    const value=row?.payload as {sourceVersion:number;建议?:MyAdvice}|undefined
    if(!value||value.sourceVersion!==Number(claim.report_version)||value.建议?.status!=='ready')throw new Error('RULE_TEMPLATE_NOT_READY')
    return value.建议
   })
   let timer:ReturnType<typeof setTimeout>|undefined
   const output=await Promise.race([generate({config,baseline:structuredClone(baseline)}),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('GENERATION_TIMEOUT')),config.timeoutSeconds*1000)})]).finally(()=>{if(timer)clearTimeout(timer)})
   const advice=mergeNarrative(baseline,output)
   const saved=await transaction(pool,async c=>{const result=await c.query(`UPDATE fitness.advice_jobs j SET status='ready',advice=$3::jsonb,generated_at=clock_timestamp(),lease_id=NULL
    WHERE j.id=$1 AND j.lease_id=$2 AND j.status='generating' AND EXISTS(
     SELECT 1 FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id CROSS JOIN fitness.ai_settings cfg
     WHERE f.id=j.report_id AND f.version=j.report_version AND b.published AND b.published_at=j.published_at AND cfg.version=j.config_version AND cfg.enabled)
    RETURNING j.id`,[claim.id,claim.lease,JSON.stringify(advice)])
    if(result.rows.length){const source=(await c.query('SELECT f.student_id,b.created_by FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id WHERE f.id=$1',[claim.report_id])).rows[0];await emitSystemNotice(c,{actorId:String(source.created_by),key:'advice:'+claim.id,kind:'advice',title:'个人提升建议已更新',body:'本次体测的个人提升建议已生成，可在成绩页面查看。',destination:{page:'advice',reportId:String(claim.report_id),studentId:String(source.student_id)},recipientSql:studentReceivers,values:[source.student_id]})}
    return result
   })
   if(saved.rows.length)completed++
  }catch{
   // 不向学生返回模型错误、接口响应或凭据。
   await read(pool,c=>c.query("UPDATE fitness.advice_jobs SET status='failed',lease_id=NULL,next_attempt_at=clock_timestamp()+interval '15 minutes' WHERE id=$1 AND lease_id=$2",[claim.id,claim.lease]))
  }
 }
 return {processed,completed}
}
