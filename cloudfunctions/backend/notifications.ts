import {randomUUID} from 'node:crypto'
import {read,transaction,type SqlPool,type Row} from './sql'
import {administrator,type Actor} from './models'
import {object,text,integer,uuid,bad} from './validation'
import {BusinessError} from '../core/errors'
import type {Notice} from '../../shared/notifications'
const select="SELECT n.*,(SELECT count(*) FROM fitness.notification_receipts r WHERE r.notice_id=n.id) AS recipients,(SELECT count(*) FROM fitness.notification_receipts r WHERE r.notice_id=n.id AND r.read_at IS NOT NULL) AS read_count FROM fitness.notifications n"
const scope=" n.created_by IN (SELECT id FROM fitness.accounts WHERE provider_scope=(SELECT provider_scope FROM fitness.accounts WHERE id=$1))"
function dto(r:Row):Notice{return {id:String(r.id),title:String(r.title),body:String(r.body),category:r.category as Notice['category'],audience:r.audience as Notice['audience'],collegeIds:r.college_ids as string[],status:r.status as Notice['status'],version:Number(r.version),publishedAt:r.published_at?new Date(String(r.published_at)).toISOString():null,readAt:r.read_at?new Date(String(r.read_at)).toISOString():null,recipients:Number(r.recipients||0),readCount:Number(r.read_count||0)}}
export function createNotifications(pool:SqlPool){return async(actor:Actor,action:string,args:unknown[]):Promise<unknown>=>{
 if(action==='getMessage')return transaction(pool,async c=>{const id=uuid(args[0]),r=(await c.query('SELECT n.* FROM fitness.notifications n WHERE n.id=$2 AND n.status=\'published\' AND EXISTS(SELECT 1 FROM fitness.notification_receipts x WHERE x.notice_id=n.id AND x.account_id=$1)',[actor.accountId,id])).rows[0];if(!r)throw new BusinessError('NOT_FOUND','消息不存在');const receipt=(await c.query('UPDATE fitness.notification_receipts SET read_at=coalesce(read_at,clock_timestamp()) WHERE notice_id=$2 AND account_id=$1 RETURNING read_at',[actor.accountId,id])).rows[0];return dto({...r,read_at:receipt.read_at})})
 if(action==='getMessagePage')return read(pool,async c=>{const q=object(args[0]),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100),filter=" FROM fitness.notification_receipts x JOIN fitness.notifications n ON n.id=x.notice_id WHERE x.account_id=$1 AND n.status='published'";const counts=(await c.query('SELECT count(*) AS total,count(*) FILTER(WHERE x.read_at IS NULL) AS unread'+filter,[actor.accountId])).rows[0];const rows=(await c.query('SELECT n.*,x.read_at'+filter+' ORDER BY x.delivered_at DESC,n.id LIMIT $2 OFFSET $3',[actor.accountId,size,(page-1)*size])).rows;return {items:rows.map(dto),total:Number(counts.total),unread:Number(counts.unread)}})
 administrator(actor)
 if(action==='getNotificationPage')return read(pool,async c=>{const q=object(args[0]),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100);return {items:(await c.query(select+' WHERE '+scope+' ORDER BY n.created_at DESC,n.id LIMIT $2 OFFSET $3',[actor.accountId,size,(page-1)*size])).rows.map(dto),total:Number((await c.query('SELECT count(*) AS n FROM fitness.notifications n WHERE '+scope,[actor.accountId])).rows[0].n)}})
 if(action==='getNotificationReceipts')return read(pool,async c=>{const q=object(args[0]),id=uuid(q.id),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100);if(!(await c.query('SELECT id FROM fitness.notifications n WHERE n.id=$2 AND '+scope,[actor.accountId,id])).rows.length)throw new BusinessError('NOT_FOUND','通知不存在');return {items:(await c.query('SELECT a.subject AS username,r.delivered_at,r.read_at FROM fitness.notification_receipts r JOIN fitness.accounts a ON a.id=r.account_id WHERE r.notice_id=$1 ORDER BY a.subject,a.id LIMIT $2 OFFSET $3',[id,size,(page-1)*size])).rows,total:Number((await c.query('SELECT count(*) AS n FROM fitness.notification_receipts WHERE notice_id=$1',[id])).rows[0].n)}})
 return transaction(pool,async c=>{
  const q=object(args[0]),id=q.id?uuid(q.id):randomUUID()
  const old=q.id?(await c.query('SELECT * FROM fitness.notifications n WHERE n.id=$2 AND '+scope+' FOR UPDATE',[actor.accountId,id])).rows[0]:null
  if(q.id&&!old)throw new BusinessError('NOT_FOUND','通知不存在')
  if(action==='publishNotification'&&old?.status==='published')return dto((await c.query(select+' WHERE n.id=$1',[id])).rows[0])
  if(old&&(old.status!=='draft'||Number(old.version)!==integer(q.version)))throw new BusinessError('VERSION_CONFLICT','通知已发布或已更新，请刷新')
  if(action==='saveNotification'){
   const title=text(q.title,100),body=text(q.body,10000),category=text(q.category),audience=text(q.audience)
   if(!['arrangement','policy'].includes(category)||!['students','college_admin'].includes(audience)||!Array.isArray(q.collegeIds)||q.collegeIds.length>200)bad()
   const ids=[...new Set(q.collegeIds.map(uuid))]
   if(ids.length&&(await c.query('SELECT id FROM fitness.colleges WHERE id=ANY($1::uuid[])',[ids])).rows.length!==ids.length)bad('学院不存在')
   if(old)await c.query('UPDATE fitness.notifications SET title=$2,body=$3,category=$4,audience=$5,college_ids=$6,version=version+1 WHERE id=$1',[id,title,body,category,audience,ids])
   else await c.query('INSERT INTO fitness.notifications(id,title,body,category,audience,college_ids,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,title,body,category,audience,ids,actor.accountId])
  }else if(action==='publishNotification'&&old){
   const target=old.audience==='students'?"JOIN fitness.student_bindings b ON b.account_id=a.id AND b.revoked_at IS NULL JOIN fitness.students s ON s.id=b.student_id WHERE NOT EXISTS(SELECT 1 FROM fitness.admin_roles ar WHERE ar.account_id=a.id)":"JOIN fitness.admin_roles ar ON ar.account_id=a.id AND ar.role='college_administrator' JOIN fitness.college_access s ON s.account_id=a.id WHERE true"
   await c.query('INSERT INTO fitness.notification_receipts(notice_id,account_id) SELECT DISTINCT $1::uuid,a.id FROM fitness.accounts a '+target+' AND NOT a.disabled AND a.provider_scope=(SELECT provider_scope FROM fitness.accounts WHERE id=$2) AND (cardinality($3::uuid[])=0 OR s.college IN (SELECT name FROM fitness.colleges WHERE id=ANY($3::uuid[]))) ON CONFLICT DO NOTHING',[id,actor.accountId,old.college_ids])
   await c.query("UPDATE fitness.notifications SET status='published',published_at=clock_timestamp(),version=version+1 WHERE id=$1",[id])
  }else bad('未知通知操作')
  await c.query('INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES($1,$2,$3,$4)',[randomUUID(),actor.accountId,action,id])
  return dto((await c.query(select+' WHERE n.id=$1',[id])).rows[0])
 })
}}
