import {archiveBatch} from './archives'
import {emitSystemNotice} from './system-events'
import {detectHealthAlerts} from './health-alerts'
import { randomUUID } from 'node:crypto'
import { BusinessError } from '../core/errors'
import { parseCsv, csvHeaders } from '../../miniprogram/admin/services/csv'
import { evaluateReport } from '../../miniprogram/domain/scoring'
import type { AdminStudent, ImportMeta, ImportPreview, ResultBatch, ResultRecord } from '../../miniprogram/admin/models'
import type { TestItem } from '../../miniprogram/models/fitness'
import { academicYear, bad, date, object, shanghaiDay, text, uuid, isMeasurementValue } from './validation'
import { hash } from './crypto'
import { dbNow, type SqlClient } from './sql'
import { report, reportSelect, student } from './models'
export async function getBatch(c:SqlClient,id:string,reportId?:string):Promise<ResultBatch>{
  const row=(await c.query('SELECT *,test_date::text AS day FROM fitness.result_batches WHERE id=$1',[id])).rows[0]
  if(!row)throw new BusinessError('NOT_FOUND','成绩批次不存在')
  const reports=(await c.query(reportSelect+' WHERE f.batch_id=$1'+(reportId?' AND f.id=$2':'')+' ORDER BY f.student_no_snapshot',reportId?[id,reportId]:[id])).rows
  const people=(await c.query('SELECT * FROM fitness.students WHERE id=ANY($1::uuid[])',[reports.map(r=>r.student_id)])).rows
  const items=(await c.query('SELECT * FROM fitness.report_items WHERE report_id=ANY($1::uuid[]) ORDER BY item_code',[reports.map(r=>r.id)])).rows
  const byStudent=new Map(people.map(r=>[r.id,r]))
  const records:ResultRecord[]=[]
  for(const r of reports){
    const current=byStudent.get(r.student_id)!
    records.push({student:{...student(current),name:String(r.name_snapshot),studentNo:String(r.student_no_snapshot),
      sex:r.sex_snapshot as AdminStudent['sex'],collegeYear:Number(r.college_year_snapshot) as AdminStudent['collegeYear']},report:await report(c,r,items.filter(item=>item.report_id===r.id))})
  }
  const start=Number(row.academic_year_start)
  return {id:String(row.id),name:String(row.name),academicYear:start+'—'+(start+1),date:String(row.day),
    published:Boolean(row.published),version:Number(row.version),records}
}
function csvTable(value:unknown,headers:string[]){
  if(typeof value!=='string'||Buffer.byteLength(value,'utf8')>1024*1024)bad('文件限1 MB')
  let table:string[][]
  try{table=parseCsv(value)}catch{bad('CSV 格式错误')}
  if(table.length<2||table.length>501||table[0].join(',')!==headers.join(','))bad('请使用对应模板，单次1至500条')
  return table
}
export async function importStudents(c:SqlClient,value:unknown):Promise<number>{
  let parsed:string[][]
  try{parsed=parseCsv(text(value,1024*1024))}catch{bad('CSV 格式错误')}
  const hasMajor=parsed[0]?.length===7
  const table=csvTable(value,['学号','姓名','性别','年级','学院','班级',...(hasMajor?['专业']:[])]),seen=new Set<string>()
  for(const [index,row] of table.slice(1).entries()){
    if(row.length!==(hasMajor?7:6)||row.slice(0,6).some(x=>!x||x.length>60)||(hasMajor&&row[6].length>100)||!/^\d{4,24}$/.test(row[0])||!['男','女'].includes(row[2])||!['1','2','3','4'].includes(row[3]))bad('第'+(index+2)+'行格式错误')
    if(seen.has(row[0]))throw new BusinessError('CONFLICT','文件内学号重复')
    seen.add(row[0])
  }
  for(const row of table.slice(1))await c.query('INSERT INTO fitness.students(id,student_no,name,sex,college_year,college,class_name,major) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [randomUUID(),row[0],row[1],row[2]==='男'?'male':'female',Number(row[3]),row[4],row[5],row[6]||''])
  return table.length-1
}
function resultRecord(person:AdminStudent,cells:string[],meta:ImportMeta,now:number):ResultRecord{
  const female=person.sex==='female',values=cells.slice(4).map(Number)
  const defs:[string,string,string][]=[['height','身高','cm'],['weight','体重','kg'],['vital','肺活量','mL'],
    ['sprint','50 米跑','秒'],['reach','坐位体前屈','cm'],['jump','立定跳远','cm'],
    [female?'situp':'pullup',female?'1 分钟仰卧起坐':'引体向上','次'],
    [female?'run800':'run1000',female?'800 米跑':'1000 米跑','秒']]
  const items:TestItem[]=defs.map(([id,name,unit],i)=>({id,name,unit,value:values[i],score:null,status:'measured',statusText:'已测量'}))
  const report={id:randomUUID(),academicYear:meta.academicYear,batch:meta.name,date:meta.date,totalScore:null as number|null,
    grade:'待评定',updatedAt:new Date(now).toISOString(),sex:person.sex,collegeYear:Number(cells[3]) as AdminStudent['collegeYear'],items}
  const assessment=evaluateReport(report)
  report.totalScore=assessment.totalScore;report.grade=assessment.grade
  for(const item of items)item.score=assessment.rows.find(x=>x.id===item.id)?.score??null
  return {student:person,report}
}
export async function previewImport(c:SqlClient,actorId:string,csv:unknown,metadata:unknown):Promise<ImportPreview>{
  const input=object(metadata),start=academicYear(input.academicYear),now=await dbNow(c)
  const roundId=uuid(input.roundId)
  const round=(await c.query('SELECT academic_year_start FROM fitness.test_rounds WHERE id=$1',[roundId])).rows[0]
  if(!round || Number(round.academic_year_start)!==start)bad('请选择与所属学年一致的测试轮次')
  const meta:ImportMeta={name:text(input.name,50),academicYear:start+'—'+(start+1),date:date(input.date),roundId}
  if(meta.date>shanghaiDay(now))bad('测试日期不能晚于今天')
  const table=csvTable(csv,csvHeaders),seen=new Set<string>(),rows:ImportPreview['rows']=[]
  for(const [index,cells] of table.slice(1).entries()){
    const errors:string[]=[],studentNo=cells[0]||'',name=cells[1]||''
    const raw=(await c.query('SELECT * FROM fitness.students WHERE student_no=$1',[studentNo])).rows[0]
    if(cells.length!==12)errors.push('列数与模板不一致')
    if(!raw)errors.push('学号未在学生名单中')
    else if(raw.name!==name||(raw.sex==='male'?'男':'女')!==cells[2])errors.push('姓名或性别与学生档案不一致')
    if(!['1','2','3','4'].includes(cells[3]))errors.push('测试时年级须为1至4')
    if(seen.has(studentNo))errors.push('文件内学号重复')
    seen.add(studentNo)
    const values=cells.slice(4).map(x=>/^-?\d+(\.\d+)?$/.test(x)?Number(x):NaN)
    if(values.some(value=>!isMeasurementValue(value)))errors.push('测量值无效，最多三位小数')
    if(values.length!==8||values.some((v,i)=>!Number.isFinite(v)||(i===4?false:i===6?v<0||!Number.isInteger(v):v<=0))||
      !Number.isInteger(values[2])||!Number.isInteger(values[7]))errors.push('测量值格式有误，次数、肺活量和耐力秒数须为整数')
    rows.push({line:index+2,studentNo,name,errors,record:raw&&!errors.length?resultRecord(student(raw),cells,meta,now):null})
  }
  const preview={token:randomUUID(),rows,valid:rows.filter(x=>!x.errors.length).length,invalid:rows.filter(x=>x.errors.length).length}
  await c.query("INSERT INTO fitness.import_jobs(id,kind,created_by,file_name,file_hash,metadata,valid_count,invalid_count,expires_at) VALUES($1,'results',$2,'results.csv',$3,$4,$5,$6,clock_timestamp()+interval '1 hour')",
    [preview.token,actorId,hash(String(csv)),JSON.stringify(meta),preview.valid,preview.invalid])
  for(const row of rows)await c.query('INSERT INTO fitness.import_rows(job_id,line_number,payload,errors) VALUES($1,$2,$3,$4)',
    [preview.token,row.line,JSON.stringify(row),JSON.stringify(row.errors)])
  return preview
}
export async function confirmImport(c:SqlClient,actorId:string,token:string):Promise<ResultBatch>{
  const job=(await c.query('SELECT * FROM fitness.import_jobs WHERE id=$1 AND created_by=$2 FOR UPDATE',[token,actorId])).rows[0]
  if(!job)throw new BusinessError('NOT_FOUND','导入任务不存在')
  if(job.state==='committed')return getBatch(c,String(job.result_batch_id))
  if(job.state!=='preview'||Date.parse(String(job.expires_at))<=await dbNow(c))throw new BusinessError('IMPORT_EXPIRED','导入预览已失效')
  if(Number(job.invalid_count)||!Number(job.valid_count))throw new BusinessError('CONFLICT','请修正全部错误后重新校验')
  const meta=job.metadata as ImportMeta,year=academicYear(meta.academicYear)
  const roundId=uuid(meta.roundId)
  const round=(await c.query('SELECT academic_year_start FROM fitness.test_rounds WHERE id=$1',[roundId])).rows[0]
  if(!round || Number(round.academic_year_start)!==year)bad('测试轮次与学年不一致，请重新预览')
  const rows=(await c.query('SELECT payload FROM fitness.import_rows WHERE job_id=$1 ORDER BY line_number',[token])).rows
  // All result writes and booking commands serialize on the student row. Lock in UUID order.
  const studentIds=rows.map(row=>(row.payload as {record:ResultRecord}).record?.student.id)
  if(studentIds.some(id=>!id))bad('导入记录缺失')
  for(const person of [...new Set(studentIds)].sort()) {
    await c.query('SELECT id FROM fitness.students WHERE id=$1 FOR UPDATE',[person])
    const exempt=(await c.query("SELECT 1 FROM fitness.exempt_applications WHERE student_id=$1 AND round_id=$2 AND status='approved'",[person,roundId])).rows.length
    if(exempt)throw new BusinessError('EXEMPT_REPORT_EXISTS','该轮次已认定免测，不能再导入正常成绩')
  }
  const id=randomUUID()
  await c.query('INSERT INTO fitness.result_batches(id,name,academic_year_start,test_date,created_by,round_id) VALUES($1,$2,$3,$4,$5,$6)',[id,meta.name,year,meta.date,actorId,roundId])
  for(const row of rows){
    const record=(row.payload as {record:ResultRecord}).record
    if(!record)bad('导入记录缺失')
    const current=(await c.query('SELECT * FROM fitness.students WHERE id=$1 FOR SHARE',[record.student.id])).rows[0]
    if(!current||current.name!==record.student.name||current.sex!==record.student.sex)throw new BusinessError('CONFLICT','学生档案已变更，请重新预览')
    const r=record.report
    if(r.items.some(item=>item.status==='measured'&&!isMeasurementValue(item.value)))bad('测量值无效，最多三位小数，请重新预览')
    const a=evaluateReport(r),reportId=randomUUID()
    await c.query('INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,sex_snapshot,college_year_snapshot,scoring_version,standard_score,bonus_score,total_score,grade) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
      [reportId,id,record.student.id,record.student.studentNo,record.student.name,r.sex,r.collegeYear,'college-2014-v1',a.standardScore,a.bonusScore,a.totalScore,a.grade])
    for(const item of r.items)await c.query('INSERT INTO fitness.report_items(report_id,item_code,unit,measured_value,status,score) VALUES($1,$2,$3,$4,$5,$6)',
      [reportId,item.id,item.unit==='秒'?'s':item.unit==='次'?'count':item.unit,item.value,item.status,a.rows.find(x=>x.id===item.id)?.score??null])
  }
  await c.query("UPDATE fitness.import_jobs SET state='committed',result_batch_id=$2,committed_at=clock_timestamp() WHERE id=$1",[token,id])
  return getBatch(c,id)
}
export async function publish(c:SqlClient,actorId:string,id:string,published:boolean,version:number){
  const row=(await c.query('SELECT * FROM fitness.result_batches WHERE id=$1 FOR UPDATE',[id])).rows[0]
  if(!row)throw new BusinessError('NOT_FOUND','成绩批次不存在')
  if(Number(row.version)!==version)throw new BusinessError('VERSION_CONFLICT','成绩批次已变更')
  if(published){
    const batch=await getBatch(c,id)
    if(!batch.records.length||batch.records.some(x=>!evaluateReport(x.report).complete))throw new BusinessError('CONFLICT','成绩不完整或待核分，不能发布')
  }
  await c.query('UPDATE fitness.result_batches SET published=$2,published_at=CASE WHEN $2 THEN clock_timestamp() ELSE NULL END,published_by=CASE WHEN $2 THEN $3::uuid ELSE NULL END,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
    [id,published,actorId])
  await c.query('INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES($1,$2,$3,$4)',
    [randomUUID(),actorId,published?'publish':'unpublish',id])
  await c.query('INSERT INTO fitness.archive_events(id,batch_id,actor_id,action) VALUES($1,$2,$3,$4)',[randomUUID(),id,actorId,published?'publish':'withdraw'])
  if(published){
    await archiveBatch(c,id,actorId)
    await emitSystemNotice(c,{actorId,key:'results:'+id+':'+(Number(row.version)+1),kind:'results',title:'体测成绩已发布',body:String(row.name)+'成绩已发布，可前往成绩页面查看。',destination:{page:'results'},recipientSql:'SELECT sb.account_id FROM fitness.student_bindings sb JOIN fitness.fitness_reports f ON f.student_id=sb.student_id WHERE sb.revoked_at IS NULL AND f.batch_id=$1',values:[id]})
    await detectHealthAlerts(c,actorId,undefined,id)
  }
  return getBatch(c,id)
}
