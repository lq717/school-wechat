import {noticeTarget,recipientQuery} from './notice-targets'
import {requireCollege} from './access'
import {randomUUID} from 'node:crypto'
import {read,transaction,type SqlPool,type Row} from './sql'
import {administrator,type Actor} from './models'
import {object,text,integer,uuid,bad,academicYear} from './validation'
import {BusinessError} from '../core/errors'
import type {Notice} from '../../shared/notifications'
const select="SELECT n.*,(SELECT count(*) FROM fitness.notification_receipts r WHERE r.notice_id=n.id) AS recipients,(SELECT count(*) FROM fitness.notification_receipts r WHERE r.notice_id=n.id AND r.read_at IS NOT NULL) AS read_count FROM fitness.notifications n"
const scope=" n.created_by IN (SELECT id FROM fitness.accounts WHERE provider_scope=(SELECT provider_scope FROM fitness.accounts WHERE id=$1))"
function dto(r:Row):Notice{return {eventType:r.event_type?String(r.event_type):null,destination:(r.destination||{}) as Record<string,string>,id:String(r.id),title:String(r.title),body:String(r.body),category:r.category as Notice['category'],audience:r.audience as Notice['audience'],collegeIds:r.college_ids as string[],status:r.status as Notice['status'],version:Number(r.version),publishedAt:r.published_at?new Date(String(r.published_at)).toISOString():null,readAt:r.read_at?new Date(String(r.read_at)).toISOString():null,recipients:Number(r.recipients||0),originCollege:r.origin_college?String(r.origin_college):null,target:noticeTarget(r.target_filter),readCount:Number(r.read_count||0)}}
export function createNotifications(pool:SqlPool){return async(actor:Actor,action:string,args:unknown[]):Promise<unknown>=>{
 const ownCollege="(SELECT college FROM fitness.college_access WHERE account_id=$1)"
 const scoreAccess=actor.access?.permissions.includes('reports.view')?'true':"n.destination->>'alertKind'='exempt_cluster'"
 const collegeAllowed=" AND (n.event_type IS NULL OR (n.audience='managers' AND n.origin_college="+ownCollege+" AND ("+scoreAccess+") AND (n.destination->>'studentId' IS NULL OR EXISTS(SELECT 1 FROM fitness.students s WHERE s.id::text=n.destination->>'studentId' AND s.college="+ownCollege+"))))"
 const allowed=actor.access?.level==='college'?collegeAllowed:actor.access?.level==='student'?" AND (n.destination->>'studentId' IS NULL OR n.destination->>'studentId'=(SELECT student_id::text FROM fitness.student_bindings WHERE account_id=$1 AND revoked_at IS NULL))":actor.access?.level==='school'?" AND (n.event_type IS NULL OR n.audience='managers')":' AND false'

 if(action==='getMessage')return transaction(pool,async c=>{const id=uuid(args[0]),r=(await c.query('SELECT n.* FROM fitness.notifications n WHERE n.id=$2 AND n.status=\'published\' AND EXISTS(SELECT 1 FROM fitness.notification_receipts x WHERE x.notice_id=n.id AND x.account_id=$1)'+allowed,[actor.accountId,id])).rows[0];if(!r)throw new BusinessError('NOT_FOUND','消息不存在');const receipt=(await c.query('UPDATE fitness.notification_receipts SET read_at=coalesce(read_at,clock_timestamp()) WHERE notice_id=$2 AND account_id=$1 RETURNING read_at',[actor.accountId,id])).rows[0];return dto({...r,read_at:receipt.read_at})})
 if(action==='getMessagePage')return read(pool,async c=>{const q=object(args[0]),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100),filter=" FROM fitness.notification_receipts x JOIN fitness.notifications n ON n.id=x.notice_id WHERE x.account_id=$1 AND n.status='published'"+allowed;const counts=(await c.query('SELECT count(*) AS total,count(*) FILTER(WHERE x.read_at IS NULL) AS unread'+filter,[actor.accountId])).rows[0];const rows=(await c.query('SELECT n.*,x.read_at'+filter+' ORDER BY x.delivered_at DESC,n.id LIMIT $2 OFFSET $3',[actor.accountId,size,(page-1)*size])).rows;return {items:rows.map(dto),total:Number(counts.total),unread:Number(counts.unread)}})
 const college=actor.access?.level==='college'?requireCollege(actor):null
 if(!college)administrator(actor)
 if(college&&['getNotificationPage','getNotificationReceipts','getNotificationTargetPage','saveNotification','publishNotification'].includes(action))requireCollege(actor,'reports.view')
 const manageScope=" n.event_type IS NULL AND "+scope+(college?' AND n.origin_college=$2':'')
 const scopeValues:unknown[]=college?[actor.accountId,college]:[actor.accountId]
 const ownScope=" n.event_type IS NULL AND "+scope+(college?' AND n.origin_college=$3':'')
 if(action==='getNotificationPage')return read(pool,async c=>{const q=object(args[0]),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100),n=scopeValues.length;return {items:(await c.query(select+' WHERE '+manageScope+' ORDER BY n.created_at DESC,n.id LIMIT $'+(n+1)+' OFFSET $'+(n+2),[...scopeValues,size,(page-1)*size])).rows.map(dto),total:Number((await c.query('SELECT count(*) AS n FROM fitness.notifications n WHERE '+manageScope,scopeValues)).rows[0].n)}})
 if(action==='getNotificationReceipts')return read(pool,async c=>{const q=object(args[0]),id=uuid(q.id),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100);if(!(await c.query('SELECT id FROM fitness.notifications n WHERE n.id=$2 AND '+ownScope,college?[actor.accountId,id,college]:[actor.accountId,id])).rows.length)throw new BusinessError('NOT_FOUND','通知不存在');return {items:(await c.query('SELECT a.subject AS username,r.delivered_at,r.read_at FROM fitness.notification_receipts r JOIN fitness.accounts a ON a.id=r.account_id WHERE r.notice_id=$1 ORDER BY a.subject,a.id LIMIT $2 OFFSET $3',[id,size,(page-1)*size])).rows,total:Number((await c.query('SELECT count(*) AS n FROM fitness.notification_receipts WHERE notice_id=$1',[id])).rows[0].n)}})
 if(action==='getNotificationTargetPage')return read(pool,async c=>{const q=object(args[0]),id=uuid(q.id),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100);const notice=(await c.query('SELECT n.* FROM fitness.notifications n WHERE n.id=$2 AND '+ownScope,college?[actor.accountId,id,college]:[actor.accountId,id])).rows[0];if(!notice)throw new BusinessError('NOT_FOUND','通知不存在');const target=recipientQuery(notice,actor.accountId),n=target.values.length;return {total:Number((await c.query('SELECT count(*) AS n FROM ('+target.sql+') recipient',target.values)).rows[0].n),items:(await c.query('SELECT * FROM ('+target.sql+') recipient ORDER BY username,id LIMIT $'+(n+1)+' OFFSET $'+(n+2),[...target.values,size,(page-1)*size])).rows}})
 return transaction(pool,async c=>{
  const q=object(args[0]),id=q.id?uuid(q.id):randomUUID()
  const old=q.id?(await c.query('SELECT * FROM fitness.notifications n WHERE n.id=$2 AND '+ownScope+' FOR UPDATE',college?[actor.accountId,id,college]:[actor.accountId,id])).rows[0]:null
  if(q.id&&!old)throw new BusinessError('NOT_FOUND','通知不存在')
  if(action==='publishNotification'&&old?.status==='published')return dto((await c.query(select+' WHERE n.id=$1',[id])).rows[0])
  if(old&&(old.status!=='draft'||Number(old.version)!==integer(q.version)))throw new BusinessError('VERSION_CONFLICT','通知已发布或已更新，请刷新')
  if(action==='saveNotification'){
   const title=text(q.title,100),body=text(q.body,10000),category=text(q.category),audience=text(q.audience)
   if(!['arrangement','policy'].includes(category)||!['students','college_admin'].includes(audience)||!Array.isArray(q.collegeIds)||q.collegeIds.length>200)bad()
   let ids=[...new Set(q.collegeIds.map(uuid))]
   const target=noticeTarget(q.target)
   if(target.academicYear)academicYear(target.academicYear)
   if(college){if(audience!=='students'||category!=='arrangement'||target.mode!=='failed')throw new BusinessError('FORBIDDEN','学院只能向本院未达标学生发送锻炼提醒');const own=(await c.query('SELECT id FROM fitness.colleges WHERE name=$1',[college])).rows[0];if(!own)bad('所属学院未登记');if(ids.some(id=>id!==own.id))throw new BusinessError('FORBIDDEN','不能向其他学院发送通知');ids=[String(own.id)]}
   if(ids.length&&(await c.query('SELECT id FROM fitness.colleges WHERE id=ANY($1::uuid[])',[ids])).rows.length!==ids.length)bad('学院不存在')
   if(old)await c.query('UPDATE fitness.notifications SET title=$2,body=$3,category=$4,audience=$5,college_ids=$6,target_filter=$7,version=version+1 WHERE id=$1',[id,title,body,category,audience,ids,JSON.stringify(target)])
   else await c.query('INSERT INTO fitness.notifications(id,title,body,category,audience,college_ids,created_by,origin_college,target_filter) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,title,body,category,audience,ids,actor.accountId,college,JSON.stringify(target)])
  }else if(action==='publishNotification'&&old){
   // 修复前保存的学院草稿可能带 all/college_admin，发布时同样要收敛到本院未达标学生。
   if(college){const pending=noticeTarget(old.target_filter);if(old.audience!=='students'||old.category!=='arrangement'||pending.mode!=='failed')throw new BusinessError('FORBIDDEN','学院只能向本院未达标学生发送锻炼提醒')}
   const recipients=recipientQuery(old,actor.accountId)
   await c.query('INSERT INTO fitness.notification_receipts(notice_id,account_id) SELECT $'+(recipients.values.length+1)+'::uuid,recipient.id FROM ('+recipients.sql+') recipient ON CONFLICT DO NOTHING',[...recipients.values,id])
   await c.query("UPDATE fitness.notifications SET status='published',published_at=clock_timestamp(),version=version+1 WHERE id=$1",[id])
  }else bad('未知通知操作')
  await c.query('INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES($1,$2,$3,$4)',[randomUUID(),actor.accountId,action,id])
  return dto((await c.query(select+' WHERE n.id=$1',[id])).rows[0])
 })
}}
