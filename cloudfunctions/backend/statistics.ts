import {read,type SqlPool,type Row} from './sql'
import {object,integer,text,bad} from './validation'
import type {StatisticsResult,StatisticsRow} from '../../shared/statistics'
const counts="count(*) AS count,count(total_score) AS scored,count(*) FILTER(WHERE total_score>=60) AS passed,count(*) FILTER(WHERE total_score>=90) AS excellent"
function result(r:Row):StatisticsRow {const scored=Number(r.scored);return {name:String(r.name||'全部'),count:Number(r.count),scored,passed:Number(r.passed),excellent:Number(r.excellent),passRate:scored?Number((100*Number(r.passed)/scored).toFixed(1)):null,excellentRate:scored?Number((100*Number(r.excellent)/scored).toFixed(1)):null}}
export async function statistics(pool:SqlPool,input:unknown):Promise<StatisticsResult>{
 const q=object(input),year=q.year===undefined?null:integer(q.year,2000,9998),college=q.college?text(q.college,60):null,grade=q.grade===undefined?null:integer(q.grade,1,4),sex=q.sex||null,group=q.group||'college'
 if(sex!==null&&!['male','female'].includes(String(sex)))bad()
 const groups:Record<string,string>={college:'college',grade:"coalesce(college_year_snapshot::text,'未知年级')",sex:"CASE sex_snapshot WHEN 'male' THEN '男' WHEN 'female' THEN '女' ELSE '未知性别' END"}
 if(typeof group!=='string'||!Object.prototype.hasOwnProperty.call(groups,group))bad()
 return read(pool,async c=>{
  const years=(await c.query('SELECT DISTINCT academic_year_start AS year FROM fitness.result_batches WHERE published ORDER BY year')).rows.map(r=>Number(r.year))
  const base="WITH ranked AS (SELECT f.*,s.college,b.academic_year_start,row_number() OVER(PARTITION BY f.student_id,b.academic_year_start ORDER BY b.test_date DESC,f.updated_at DESC,f.id DESC) AS rn FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id JOIN fitness.students s ON s.id=f.student_id WHERE b.published), selected AS (SELECT * FROM ranked WHERE rn=1 AND ($1::text IS NULL OR college=$1) AND ($2::int IS NULL OR college_year_snapshot=$2) AND ($3::text IS NULL OR sex_snapshot=$3)), filtered AS (SELECT * FROM selected WHERE ($4::int IS NULL OR academic_year_start=$4)) "
  const params=[college,grade,sex,year]
  const summary=result((await c.query(base+'SELECT '+counts+' FROM filtered',params)).rows[0])
  const grouped=(await c.query(base+'SELECT '+groups[group]+' AS name,'+counts+' FROM filtered GROUP BY 1 ORDER BY 1',params)).rows.map(result)
  const trend=(await c.query(base+"SELECT academic_year_start::text||'—'||(academic_year_start+1)::text AS name,"+counts+' FROM selected GROUP BY academic_year_start ORDER BY academic_year_start',params)).rows.map(result)
  const weak=(await c.query(base+"SELECT i.item_code AS name,count(*) AS count,count(*) FILTER(WHERE coalesce(i.review_score,i.score)<60) AS failed FROM filtered f JOIN fitness.report_items i ON i.report_id=f.id WHERE i.status='measured' AND coalesce(i.review_score,i.score) IS NOT NULL GROUP BY i.item_code ORDER BY count(*) FILTER(WHERE coalesce(i.review_score,i.score)<60)::numeric/count(*) DESC,i.item_code",params)).rows.map(r=>({name:String(r.name),count:Number(r.count),failed:Number(r.failed),rate:Number((100*Number(r.failed)/Number(r.count)).toFixed(1))}))
  return {years,summary,groups:grouped,trend,weak}
 })
}
