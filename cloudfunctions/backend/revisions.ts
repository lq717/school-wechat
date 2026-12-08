import { randomUUID } from 'node:crypto'
import { BusinessError } from '../core/errors'
import { evaluateReport } from '../../miniprogram/domain/scoring'
import { object, uuid, integer, text, bad, isMeasurementValue } from './validation'
import { report, reportSelect } from './models'
import { getBatch } from './imports'
import type { SqlClient } from './sql'
import type { ReportRevision } from '../../shared/administration'

export async function reviseReport(c:SqlClient,actorId:string,input:unknown){
  const q=object(input),id=uuid(q.reportId),version=integer(q.batchVersion),reason=text(q.reason,500)
  if(!Array.isArray(q.items)||!q.items.length||q.items.length>8)bad('请选择1至8个项目')
  const initial=(await c.query('SELECT batch_id FROM fitness.fitness_reports WHERE id=$1',[id])).rows[0]
  if(!initial)throw new BusinessError('NOT_FOUND','成绩不存在')
  // 与发布共用批次锁，防止发布检查与成绩修订交错。
  const batch=(await c.query('SELECT * FROM fitness.result_batches WHERE id=$1 FOR UPDATE',[initial.batch_id])).rows[0]
  if(Number(batch.version)!==version)throw new BusinessError('VERSION_CONFLICT','批次已更新，请刷新')
  if(batch.published)throw new BusinessError('CONFLICT','请先撤回发布后修订')
  await c.query('SELECT id FROM fitness.fitness_reports WHERE id=$1 FOR UPDATE',[id])
  const load=async()=>report(c,(await c.query(reportSelect+' WHERE f.id=$1',[id])).rows[0])
  const before=await load(),seen=new Set<string>()
  if(before.source==='exempt')throw new BusinessError('CONFLICT','整次免测认定不能通过单项成绩修订变更')
  for(const raw of q.items){
    const item=object(raw),code=text(item.id,20),existing=before.items.find(x=>x.id===code),status=String(item.status)
    if(!existing||seen.has(code)||!['measured','missing','exempt','pending'].includes(status))bad('项目不存在、重复或状态无效')
    seen.add(code)
    const value=item.value
    if(status==='measured'){
      if(!isMeasurementValue(value))bad('测量值无效，最多三位小数')
      if(code!=='reach'&&value<0)bad('测量值不能为负数')
      if(['height','weight','sprint','run800','run1000'].includes(code)&&value<=0)bad('测量值须大于零')
      if(['vital','pullup','situp'].includes(code)&&!Number.isInteger(value))bad('该项目须为整数')
    }else if(value!==null)bad('非实测项目不填写测量值')
    let score:number|null=null,bonus:number|null=null
    if(item.review!==undefined){
      const review=object(item.review)
      if(status!=='measured'||['height','weight'].includes(code))bad('仅实测计分项目可以核分')
      const finiteTenth=(v:unknown,max:number):number=>{
        if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>max||Math.abs(v*10-Math.round(v*10))>0.00001)bad('核分最多一位小数，超出范围')
        return v
      }
      score=finiteTenth(review.score,100);bonus=finiteTenth(review.bonus,10)
      if(bonus>0&&!['pullup','situp','run800','run1000'].includes(code))bad('该项目不支持加分')
    }
    await c.query('UPDATE fitness.report_items SET status=$3,measured_value=$4,score=NULL,review_score=$5,review_bonus=$6,review_reason=$7 WHERE report_id=$1 AND item_code=$2',
      [id,code,status,value,score,bonus,score===null?null:reason])
  }
  const current=await load(),assessment=evaluateReport(current)
  for(const item of current.items){
    const score=assessment.rows.find(r=>r.id===item.id)?.score??null
    await c.query('UPDATE fitness.report_items SET score=$3 WHERE report_id=$1 AND item_code=$2',[id,item.id,score])
  }
  await c.query('UPDATE fitness.fitness_reports SET standard_score=$2,bonus_score=$3,total_score=$4,grade=$5,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
    [id,assessment.standardScore,assessment.bonusScore,assessment.totalScore,assessment.grade])
  const after=await load()
  await c.query('INSERT INTO fitness.report_revisions(id,report_id,actor_id,reason,before_report,after_report) VALUES($1,$2,$3,$4,$5,$6)',
    [randomUUID(),id,actorId,reason,JSON.stringify(before),JSON.stringify(after)])
  await c.query('UPDATE fitness.result_batches SET version=version+1,updated_at=clock_timestamp() WHERE id=$1',[initial.batch_id])
  return getBatch(c,String(initial.batch_id),q.responseScope==='report'?id:undefined)
}

export async function getReportRevisions(c:SqlClient,id:string):Promise<ReportRevision[]>{
  if(!(await c.query('SELECT id FROM fitness.fitness_reports WHERE id=$1',[id])).rows.length)throw new BusinessError('NOT_FOUND','成绩不存在')
  return (await c.query('SELECT * FROM fitness.report_revisions WHERE report_id=$1 ORDER BY occurred_at DESC,id DESC LIMIT 100',[id])).rows.map(r=>({
    id:String(r.id),reportId:String(r.report_id),actorId:String(r.actor_id),reason:String(r.reason),
    occurredAt:new Date(String(r.occurred_at)).toISOString(),before:r.before_report as ReportRevision['before'],after:r.after_report as ReportRevision['after'],
  }))
}
