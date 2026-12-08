import {read,type SqlPool} from './sql'
import {BusinessError} from '../core/errors'
import type {AdviceEnvelope,MyAdvice} from '../../miniprogram/models/analysis'

export async function getAdviceStatus(pool:SqlPool,studentId:string,reportId:string):Promise<AdviceEnvelope>{
 return read(pool,async c=>{
  const row=(await c.query(`SELECT f.version,f.source,f.total_score,f.updated_at,b.published_at,b.test_date::text AS date,b.academic_year_start,
   cfg.enabled,cfg.version AS config_version,
   greatest(f.updated_at,b.published_at)+cfg.delay_hours*interval '1 hour' AS due_at,
   clock_timestamp() AS now FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id
   CROSS JOIN fitness.ai_settings cfg WHERE f.id=$1 AND f.student_id=$2 AND b.published`,[reportId,studentId])).rows[0]
  if(!row)throw new BusinessError('NOT_FOUND','成绩不存在或尚未发布')
  const result:AdviceEnvelope={status:'waiting',expectedAt:new Date(String(row.due_at)).toISOString(),generatedAt:null,
   reportDate:String(row.date),academicYear:String(row.academic_year_start)+'—'+String(Number(row.academic_year_start)+1),advice:null}
  if(row.source==='exempt')return {...result,status:'exempt',expectedAt:null}
  if(row.total_score===null)return {...result,status:'incomplete',expectedAt:null}
  const job=(await c.query(`SELECT * FROM fitness.advice_jobs WHERE report_id=$1 AND report_version=$2 AND config_version=$3 AND published_at=$4`,
   [reportId,row.version,row.config_version,row.published_at])).rows[0]
  if(job?.status==='ready')return {...result,status:'ready',planId:String(job.id),generatedAt:new Date(String(job.generated_at)).toISOString(),advice:job.advice as MyAdvice}
  if(!row.enabled)return {...result,status:'disabled',expectedAt:null}
  if(job?.status==='generating'&&new Date(String(job.lease_until)).getTime()>new Date(String(row.now)).getTime())return {...result,status:'generating'}
  if(job?.status==='failed')return {...result,status:'failed'}
  const old=(await c.query("SELECT 1 FROM fitness.advice_jobs WHERE report_id=$1 AND status='ready' LIMIT 1",[reportId])).rows.length>0
  if(old)return {...result,status:'stale'}
  return {...result,status:new Date(String(row.due_at)).getTime()>new Date(String(row.now)).getTime()?'waiting':'queued'}
 })
}
