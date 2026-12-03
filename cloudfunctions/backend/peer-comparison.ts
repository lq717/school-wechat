import { integer } from './validation'
import { BusinessError } from '../core/errors'
import { read, type SqlPool } from './sql'
import type { PeerComparison } from '../../miniprogram/models/analysis'

const names:Record<string,string>={vital:'肺活量',sprint:'50米跑',reach:'坐位体前屈',jump:'立定跳远',pullup:'引体向上',situp:'仰卧起坐',run800:'800米跑',run1000:'1000米跑'}
const minimumSample=5
const number=(value:unknown)=>value===null||value===undefined?null:Math.round(Number(value)*10)/10

// 只返回汇总，不返回同学身份或明细。班级名称必须由本人绑定的学生记录确定。
export async function getPeerComparison(pool:SqlPool,studentId:string,reportId:string,scope:unknown,pageValue:unknown=1):Promise<PeerComparison>{
 if(scope!=='grade'&&scope!=='class')throw new BusinessError('INVALID_ARGUMENT','请选择同年级或本班对比')
 const historyPage=integer(pageValue,1,100000)
 return read(pool,async c=>{
  const row=(await c.query(`SELECT f.batch_id,f.sex_snapshot,f.college_year_snapshot,f.total_score,f.grade,b.test_date::text AS date,s.college,s.class_name
   FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id JOIN fitness.students s ON s.id=f.student_id
   WHERE f.id=$1 AND f.student_id=$2 AND b.published`,[reportId,studentId])).rows[0]
  if(!row)throw new BusinessError('NOT_FOUND','成绩不存在或尚未发布')
  const own=(await c.query("SELECT item_code,score,status FROM fitness.report_items WHERE report_id=$1 ORDER BY item_code",[reportId])).rows.filter(item=>{
   const code=String(item.item_code)
   if(!names[code])return false
   if(row.sex_snapshot==='male'&&['situp','run800'].includes(code))return false
   if(row.sex_snapshot==='female'&&['pullup','run1000'].includes(code))return false
   return true
  }).sort((a,b)=>Object.keys(names).indexOf(String(a.item_code))-Object.keys(names).indexOf(String(b.item_code)))
  const historyTotal=Number((await c.query('SELECT count(*) AS n FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id WHERE f.student_id=$1 AND b.published',[studentId])).rows[0].n)
  const historyRows=(await c.query('SELECT f.id,b.test_date::text AS date,f.total_score,f.grade FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id WHERE f.student_id=$1 AND b.published ORDER BY b.test_date DESC,f.id LIMIT $2 OFFSET $3',[studentId,20,(historyPage-1)*20])).rows.reverse()
  const history=historyRows.map(r=>({date:String(r.date),score:number(r.total_score),grade:String(r.grade||'待评定')}))
  const past=historyRows.length?(await c.query('SELECT report_id,item_code,score,status FROM fitness.report_items WHERE report_id=ANY($1::uuid[])',[historyRows.map(r=>r.id)])).rows:[]
  const itemTrends=own.filter(r=>names[String(r.item_code)]).map(r=>({name:names[String(r.item_code)],points:historyRows.map(h=>{const item=past.find(p=>p.report_id===h.id&&p.item_code===r.item_code);return {date:String(h.date),score:item?.status==='measured'?number(item.score):null,grade:''}})}))
  const result:PeerComparison={date:String(row.date),grade:String(row.grade||'待评定'),history,historyPage,historyTotal,itemTrends,scope,label:scope==='class'?'本班':'同年级',minimumSample,sampleSize:0,mine:number(row.total_score),average:null,note:'同批次、同性别、同年级，排除本人及免测认定；均分按有效成绩统计，班级归属以当前学生名单为准。',items:own.filter(r=>names[String(r.item_code)]).map(r=>({code:String(r.item_code),name:names[String(r.item_code)],mine:r.status==='measured'?number(r.score):null,average:null,sampleSize:0})),grades:[]}
  if(!row.sex_snapshot||!row.college_year_snapshot){result.note='成绩的性别或年级信息不完整，暂不能进行群体对比。';return result}
  const filter=` FROM fitness.fitness_reports f JOIN fitness.students s ON s.id=f.student_id
   JOIN fitness.result_batches b ON b.id=f.batch_id
   WHERE f.batch_id=$1 AND b.published AND f.student_id<>$2 AND f.sex_snapshot=$3 AND f.college_year_snapshot=$4
   AND f.source='import' AND ($5='grade' OR (s.college=$6 AND s.class_name=$7))`
  const params=[row.batch_id,studentId,row.sex_snapshot,row.college_year_snapshot,scope,row.college,row.class_name]
  const aggregate=(await c.query(`SELECT count(f.total_score)::int AS n,avg(f.total_score) AS average,
   count(*) FILTER(WHERE f.total_score>=90)::int AS excellent,
   count(*) FILTER(WHERE f.total_score>=80 AND f.total_score<90)::int AS good,
   count(*) FILTER(WHERE f.total_score>=60 AND f.total_score<80)::int AS pass,
   count(*) FILTER(WHERE f.total_score<60)::int AS fail`+filter,params)).rows[0]
  result.sampleSize=Number(aggregate.n)
  if(result.sampleSize<minimumSample){result.note=`有效同学样本不足 ${minimumSample} 人，暂不展示群体均分和分布。`;return result}
  result.average=number(aggregate.average)
  result.grades=[{name:'优秀',count:Number(aggregate.excellent)},{name:'良好',count:Number(aggregate.good)},{name:'及格',count:Number(aggregate.pass)},{name:'不及格',count:Number(aggregate.fail)}]
  const averages=(await c.query(`SELECT i.item_code,count(i.score)::int AS n,avg(i.score) AS average FROM fitness.report_items i
   JOIN (SELECT f.id`+filter+`) peers ON peers.id=i.report_id WHERE i.status='measured' GROUP BY i.item_code`,params)).rows
  result.items=result.items.map(item=>{const a=averages.find(r=>r.item_code===item.code);const n=Number(a?.n||0);return {...item,sampleSize:n,average:n>=minimumSample?number(a?.average):null}})
  return result
 })
}
