import {emitSystemNotice} from './system-events'
import {randomUUID} from 'node:crypto'
import {read,transaction,type SqlPool,type SqlClient,type Row} from './sql'
import {studentId,type Actor} from './models'
import {isSchool} from '../../shared/access'
import {object,text,integer,uuid,bad,date} from './validation'
import {BusinessError} from '../core/errors'
import type {Feedback} from '../../shared/feedback'
const iso=(v:unknown)=>new Date(String(v)).toISOString()
function dto(r:Row):Feedback{return {isRead:Boolean(r.is_read),id:String(r.id),category:String(r.category),description:String(r.description),context:String(r.context),status:r.status as Feedback['status'],studentName:String(r.student_name),studentNo:String(r.student_no),college:String(r.college),className:String(r.class_name),createdAt:iso(r.created_at),reply:String(r.reply),repliedAt:r.replied_at?iso(r.replied_at):null,version:Number(r.version)}}
async function quota(c:SqlClient,id:string){const r=(await c.query("SELECT count(*) FILTER(WHERE created_day=(clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date) AS used, greatest(0,ceil(60-extract(epoch FROM clock_timestamp()-max(created_at)))) AS wait FROM fitness.feedback WHERE student_id=$1",[id])).rows[0];return {remaining:Math.max(0,3-Number(r.used)),limit:3,retryAfter:Number(r.wait||0)}}
export function createFeedback(pool:SqlPool){return async(actor:Actor,action:string,args:unknown[])=>{
 const mine=action.startsWith('getMy')||action==='submitFeedback'||action==='getFeedbackQuota'
 let person:string|undefined
 if(mine){if(actor.roles.length)throw new BusinessError('FORBIDDEN','请使用学生身份提交问题');person=studentId(actor)}
 else if(!isSchool(actor.roles)&&!(actor.roles.includes('college_administrator')&&actor.access?.college))throw new BusinessError('FORBIDDEN','需要管理权限')
 if(action==='getFeedbackQuota')return read(pool,c=>quota(c,person!))
 const values:unknown[]=mine?[person]:[actor.accountId]
 let filter=mine?' f.student_id=$1':" f.account_id IN (SELECT id FROM fitness.accounts WHERE provider_scope=(SELECT provider_scope FROM fitness.accounts WHERE id=$1))"
 if(!mine&&!isSchool(actor.roles)){values.push(actor.access!.college);filter+=' AND EXISTS(SELECT 1 FROM fitness.students current_student WHERE current_student.id=f.student_id AND current_student.college=$2)'}
 if(action==='getMyFeedbackPage'||action==='getFeedbackPage')return read(pool,async c=>{
  const q=object(args[0]),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100)
  for(const [field,column] of [['status','status'],['category','category'],['college','college']] as const)if(q[field]){values.push(text(q[field],100));filter+=field==='college'?` AND EXISTS(SELECT 1 FROM fitness.students current_student WHERE current_student.id=f.student_id AND current_student.college=$${values.length})`:` AND f.${column}=$${values.length}`}
  const start=q.startDate?date(q.startDate):'',end=q.endDate?date(q.endDate):''
  if(start&&end&&start>end)bad('日期范围不正确')
  if(start){values.push(start);filter+=` AND f.created_day>=$${values.length}::date`}
  if(end){values.push(end);filter+=` AND f.created_day<=$${values.length}::date`}
  if(q.search){values.push(text(q.search,100));filter+=` AND position(lower($${values.length}) in lower(f.student_name||' '||f.student_no||' '||f.description))>0`}
  const counts=(await c.query('SELECT count(*) AS n'+(mine?'':',count(*) FILTER(WHERE NOT($1::uuid=ANY(f.read_by))) AS unread')+' FROM fitness.feedback f WHERE '+filter,values)).rows[0]
  const total=Number(counts.n),unread=Number(counts.unread||0)
  values.push(size,(page-1)*size)
  return {total,unread,items:(await c.query('SELECT f.*'+(mine?'':',($1::uuid=ANY(f.read_by)) AS is_read')+' FROM fitness.feedback f WHERE '+filter+` ORDER BY f.created_at DESC,f.id LIMIT $${values.length-1} OFFSET $${values.length}`,values)).rows.map(dto)}
 })
 if(action==='getMyFeedbackDetail'||action==='getFeedbackDetail')return read(pool,async c=>{values.push(uuid(args[0]));const r=(await c.query('SELECT f.* FROM fitness.feedback f WHERE '+filter+` AND f.id=$${values.length}`,values)).rows[0];if(!r)throw new BusinessError('NOT_FOUND','问题不存在');if(!mine){await c.query('UPDATE fitness.feedback SET read_by=array_append(read_by,$2::uuid) WHERE id=$1 AND NOT($2::uuid=ANY(read_by))',[r.id,actor.accountId]);r.is_read=true}return dto(r)})
 return transaction(pool,async c=>{
  const q=object(args[0])
  if(action==='submitFeedback'){
   const id=person!,requestId=text(q.requestId,128),category=text(q.category,20),description=text(q.description,2000),context=q.context===undefined?'':typeof q.context==='string'&&q.context.length<=200?q.context.trim():bad()
   if(!['booking','results','identity','other'].includes(category)||description.length<10)bad('请填写10至2000字的问题描述')
   // Lock the student, not account: multiple linked accounts share the same quota.
   const student=(await c.query('SELECT * FROM fitness.students WHERE id=$1 FOR UPDATE',[id])).rows[0]
   const old=(await c.query('SELECT * FROM fitness.feedback WHERE student_id=$1 AND request_id=$2',[id,requestId])).rows[0]
   if(old){if(old.category!==category||old.description!==description||old.context!==context)throw new BusinessError('CONFLICT','提交内容已变化，请核实上次结果后重新提交');return dto(old)}
   const limit=await quota(c,id)
   if(!limit.remaining)throw new BusinessError('RATE_LIMITED','今日已提交3次，请于北京时间明日零点后再试')
   if(limit.retryAfter)throw new BusinessError('RATE_LIMITED',`提交过于频繁，请${limit.retryAfter}秒后再试`)
   if((await c.query("SELECT 1 FROM fitness.feedback WHERE student_id=$1 AND category=$2 AND description=$3 AND status<>'resolved'",[id,category,description])).rows.length)throw new BusinessError('CONFLICT','相同问题已提交，请在我的反馈中查看处理进度')
   return dto((await c.query('INSERT INTO fitness.feedback(id,account_id,student_id,request_id,category,description,context,student_name,student_no,college,class_name) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',[randomUUID(),actor.accountId,id,requestId,category,description,context,student.name,student.student_no,student.college,student.class_name])).rows[0])
  }
  if(action!=='handleFeedback')bad('未知问题反馈操作')
  values.push(uuid(q.id));const r=(await c.query('SELECT f.* FROM fitness.feedback f WHERE '+filter+` AND f.id=$${values.length} FOR UPDATE`,values)).rows[0]
  if(!r)throw new BusinessError('NOT_FOUND','问题不存在或不在权限范围')
  if(Number(r.version)!==integer(q.version)||r.status==='resolved')throw new BusinessError('VERSION_CONFLICT','问题已更新或办结，请刷新')
  const status=text(q.status),reply=status==='resolved'?text(q.reply,2000):''
  if(!['processing','resolved'].includes(status))bad()
  if(status==='resolved'&&reply.length<2)bad('请填写处理回复')
  const updated=(await c.query("UPDATE fitness.feedback SET status=$2,reply=$3,replied_at=CASE WHEN $2='resolved' THEN clock_timestamp() ELSE NULL END,handled_by=$4,version=version+1 WHERE id=$1 RETURNING *",[r.id,status,reply,actor.accountId])).rows[0]
  if(status==='resolved'){
   await emitSystemNotice(c,{actorId:actor.accountId,key:'feedback:'+String(r.id),kind:'feedback',title:'问题反馈处理结果',body:'您提交的问题已有回复。\n\n'+reply+'\n\n可在“联系管理员—我的反馈”查看完整问题与处理结果。',destination:{page:'feedback',studentId:String(r.student_id)},recipientSql:'SELECT id FROM fitness.accounts WHERE id=$1',values:[r.account_id]})
  }
  await c.query('INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES($1,$2,$3,$4)',[randomUUID(),actor.accountId,'feedback_'+status,r.id])
  return dto(updated)
 })
}}
