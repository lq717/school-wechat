import {randomUUID} from 'node:crypto'
import type {SqlClient} from './sql'
import {emitSystemNotice,scopeOf} from './system-events'

// Run in the source transaction or a trusted scheduler. SQL computes candidates;
// each invocation creates at most 200 new alerts and never returns an unpaged roster.
export async function detectHealthAlerts(c:SqlClient,actorId:string,person?:string,batch?:string){
 const scope=await scopeOf(c,actorId)
 const candidates=(await c.query(`WITH cfg AS (SELECT * FROM fitness.automation_settings WHERE id=true),
 ranked AS (
  SELECT f.*,s.college,s.class_name,b.academic_year_start,b.test_date,
   row_number() OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS seq,
   lead(f.total_score,1) OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS prev,
   lead(f.total_score,2) OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS prev2,
   lead(f.scoring_version,2) OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS old_standard,
   lead(f.scoring_version,1) OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS prev_standard,
   lead(f.college_year_snapshot,1) OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS prev_year,
   lead(f.college_year_snapshot,2) OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS old_year,
   lead(f.sex_snapshot,1) OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS prev_sex,
   lead(f.sex_snapshot,2) OVER(PARTITION BY f.student_id ORDER BY b.test_date DESC,b.created_at DESC,f.id) AS old_sex
  FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id JOIN fitness.students s ON s.id=f.student_id
  WHERE b.published AND f.source='import' AND f.total_score IS NOT NULL AND ($2::uuid IS NULL OR f.student_id=$2)
  AND ($3::uuid IS NULL OR f.student_id IN (SELECT student_id FROM fitness.fitness_reports WHERE batch_id=$3))
 ), candidates AS (
  SELECT 'failed:'||ranked.id::text||':'||ranked.version||':'||college AS event_key,'failed' AS kind,academic_year_start,college,class_name,student_id,ranked.id AS report_id,
   name_snapshot||'体测成绩未达标' AS title,'学生：'||name_snapshot||'（'||student_no_snapshot||'），本次总分 '||total_score||' 分，请核查并安排指导。' AS body
  FROM ranked,cfg WHERE seq=1 AND total_score<cfg.failed_score
  UNION ALL
  SELECT 'decline:'||ranked.id::text||':'||ranked.version||':'||college,'decline',academic_year_start,college,class_name,student_id,ranked.id,
   name_snapshot||'体测成绩连续下降','最近三次已发布成绩依次为 '||prev2||'、'||prev||'、'||total_score||' 分，请核查并安排指导。'
  FROM ranked,cfg WHERE seq=1 AND prev-total_score>=cfg.decline_delta AND prev2-prev>=cfg.decline_delta
   AND scoring_version=old_standard AND scoring_version=prev_standard AND sex_snapshot=old_sex AND sex_snapshot=prev_sex AND (college_year_snapshot<=2)=(prev_year<=2) AND (college_year_snapshot<=2)=(old_year<=2)
  UNION ALL
  SELECT 'exempt:'||e.round_id::text||':'||s.college||':'||s.class_name,'exempt_cluster',e.academic_year_start,s.college,s.class_name,NULL::uuid,NULL::uuid,
   s.class_name||'免测申请集中','最近 '||cfg.exempt_days||' 天本班共有 '||count(DISTINCT e.student_id)||' 人申请免测，占当前班级人数 '||round(count(DISTINCT e.student_id)*100.0/nullif((SELECT count(*) FROM fitness.students x WHERE x.college=s.college AND x.class_name=s.class_name),0),1)||'%，请核查。'
  FROM fitness.exempt_applications e JOIN fitness.students s ON s.id=e.student_id CROSS JOIN cfg
  WHERE $3::uuid IS NULL AND ($2::uuid IS NULL OR EXISTS(SELECT 1 FROM fitness.students focus WHERE focus.id=$2 AND focus.college=s.college AND focus.class_name=s.class_name)) AND e.status IN ('pending','pending_school','approved') AND s.class_name<>'' AND e.created_at>=clock_timestamp()-cfg.exempt_days*interval '1 day'
  GROUP BY e.round_id,e.academic_year_start,s.college,s.class_name,cfg.exempt_min,cfg.exempt_percent,cfg.exempt_days
  HAVING count(DISTINCT e.student_id)>=cfg.exempt_min AND count(DISTINCT e.student_id)*100.0>=cfg.exempt_percent*(SELECT count(*) FROM fitness.students x WHERE x.college=s.college AND x.class_name=s.class_name)
 ) SELECT * FROM candidates n WHERE NOT EXISTS(SELECT 1 FROM fitness.health_alerts h WHERE h.scope=$1 AND h.event_key=n.event_key)
 ORDER BY event_key LIMIT 200`,[scope,person||null,batch||null])).rows
 let created=0
 for(const r of candidates){
  const id=randomUUID()
  if(!(await c.query('INSERT INTO fitness.health_alerts(id,scope,event_key,kind,academic_year_start,college,class_name,student_id,report_id,title,body) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING id',[id,scope,r.event_key,r.kind,r.academic_year_start,r.college,r.class_name,r.student_id,r.report_id,r.title,r.body])).rows.length)continue
  created++
  await emitSystemNotice(c,{actorId,key:'warning:'+id,kind:'warning',title:String(r.title),body:String(r.body),audience:'managers',college:String(r.college),destination:{page:'alerts',alertKind:String(r.kind),...(r.student_id?{studentId:String(r.student_id)}:{})},recipientSql:"SELECT r.account_id FROM fitness.admin_roles r LEFT JOIN fitness.college_access a ON a.account_id=r.account_id WHERE r.role='administrator' OR (r.role='college_administrator' AND a.college=$1 AND ($2='exempt_cluster' OR a.permissions @> ARRAY['reports.view']))",values:[r.college,r.kind]})
 }
 return created
}
