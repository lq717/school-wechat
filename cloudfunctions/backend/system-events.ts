import {randomUUID} from 'node:crypto'
import {read,transaction,type SqlClient,type SqlPool,type Row} from './sql'
import {systemAdministrator,type Actor} from './models'
import {requireCollege} from './access'
import {BusinessError} from '../core/errors'
import {object,integer,text,bad} from './validation'
import {eventLabels,type EventKind,type AutomationSettings} from '../../shared/system-events'

export const scopeOf=async(c:SqlClient,actorId:string)=>String((await c.query('SELECT provider_scope FROM fitness.accounts WHERE id=$1',[actorId])).rows[0].provider_scope)
function settings(r:Row):AutomationSettings{return {version:Number(r.version),rules:r.rules as AutomationSettings['rules'],failedScore:Number(r.failed_score),declineDelta:Number(r.decline_delta),exemptMin:Number(r.exempt_min),exemptPercent:Number(r.exempt_percent),exemptDays:Number(r.exempt_days)}}
export async function emitSystemNotice(c:SqlClient,input:{actorId:string;key:string;kind:EventKind;title:string;body:string;audience?:'students'|'managers';college?:string;destination?:Record<string,string>;recipientSql:string;values:unknown[]}){
 const scope=await scopeOf(c,input.actorId),event=randomUUID()
 const rule=(await c.query('SELECT rules FROM fitness.automation_settings WHERE id=true')).rows[0].rules as Record<string,boolean>
 const status=rule[input.kind]===false?'disabled':'empty'
 if(!(await c.query('INSERT INTO fitness.automation_events(id,scope,event_key,event_type,status) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',[event,scope,input.key,input.kind,status])).rows.length)return
 if(status==='disabled')return
 const id=randomUUID()
 await c.query("INSERT INTO fitness.notifications(id,title,body,category,audience,status,created_by,published_at,event_type,destination,origin_college) VALUES($1,$2,$3,$4,$5,'published',$6,clock_timestamp(),$4,$7,$8)",[id,input.title,input.body,input.kind,input.audience||'students',input.actorId,JSON.stringify(input.destination||{}),input.college||null])
 const n=input.values.length
 // Receivers are selected by trusted business SQL; every receiver stays in this platform scope.
 const delivered=await c.query('WITH delivered AS (INSERT INTO fitness.notification_receipts(notice_id,account_id) SELECT $'+(n+1)+'::uuid,a.id FROM fitness.accounts a WHERE NOT a.disabled AND a.provider_scope=$'+(n+2)+' AND a.id IN ('+input.recipientSql+') ON CONFLICT DO NOTHING RETURNING account_id) SELECT count(*) AS n FROM delivered',[...input.values,id,scope])
 await c.query("UPDATE fitness.automation_events SET notice_id=$2,recipients=$3,status=CASE WHEN $3>0 THEN 'delivered' ELSE 'empty' END WHERE id=$1",[event,id,Number(delivered.rows[0].n)])
}
export const studentReceivers='SELECT account_id FROM fitness.student_bindings WHERE revoked_at IS NULL AND student_id=$1'

export function automationApi(pool:SqlPool){return async(actor:Actor,action:string,input:unknown)=>{
 if(action==='getHealthAlertPage'){
  if(!['school','college'].includes(actor.access?.level||''))throw new BusinessError('FORBIDDEN','仅学校和学院可查看预警')
  const college=actor.access?.level==='college'?requireCollege(actor):'',q=object(input),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100)
  if(college&&q.college&&q.college!==college)throw new BusinessError('FORBIDDEN','不能查看其他学院预警')
  const kind=q.kind?text(q.kind):'';if(kind&&!['failed','decline','exempt_cluster'].includes(kind))bad()
  return read(pool,async c=>{const scope=await scopeOf(c,actor.accountId),values=[scope,college||(q.college?text(q.college,60):''),kind,q.search?text(q.search,100):''],where=" FROM fitness.health_alerts h WHERE h.scope=$1 AND ($2='' OR h.college=$2) AND ($3='' OR h.kind=$3) AND ($4='' OR position($4 in h.title||h.class_name)>0)"+(college?" AND (h.student_id IS NULL OR EXISTS(SELECT 1 FROM fitness.students s WHERE s.id=h.student_id AND s.college=$2))":'')+(college&&!actor.access?.permissions.includes('reports.view')?" AND h.kind='exempt_cluster'":'');return {total:Number((await c.query('SELECT count(*) AS n'+where,values)).rows[0].n),items:(await c.query("SELECT h.*,(SELECT f.status FROM fitness.alert_followups f WHERE f.alert_id=h.id ORDER BY f.created_at DESC,f.id DESC LIMIT 1) AS followup_status,(SELECT e.notice_id FROM fitness.automation_events e WHERE e.scope=h.scope AND e.event_key='warning:'||h.id::text) AS notice_id"+where+' ORDER BY h.created_at DESC,h.id LIMIT $5 OFFSET $6',[...values,size,(page-1)*size])).rows}})
 }
 systemAdministrator(actor)
 if(action==='getAutomationSettings')return read(pool,async c=>settings((await c.query('SELECT * FROM fitness.automation_settings')).rows[0]))
 if(action==='saveAutomationSettings')return transaction(pool,async c=>{
  const q=object(input),rules=object(q.rules)
  if(Object.keys(rules).length!==Object.keys(eventLabels).length||Object.keys(rules).some(k=>!(k in eventLabels)||typeof rules[k]!=='boolean'))bad()
  const row=(await c.query('UPDATE fitness.automation_settings SET rules=$2,failed_score=$3,decline_delta=$4,exempt_min=$5,exempt_percent=$6,exempt_days=$7,version=version+1 WHERE id=true AND version=$1 RETURNING *',[integer(q.version),JSON.stringify(rules),integer(q.failedScore,1,100),integer(q.declineDelta,1,30),integer(q.exemptMin,2,100),integer(q.exemptPercent,1,100),integer(q.exemptDays,1,90)])).rows[0]
  if(!row)throw new BusinessError('VERSION_CONFLICT','规则已更新，请刷新')
  return settings(row)
 })
 if(action==='getAutomationEventPage')return read(pool,async c=>{const q=object(input),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100),scope=await scopeOf(c,actor.accountId);return {total:Number((await c.query('SELECT count(*) AS n FROM fitness.automation_events WHERE scope=$1',[scope])).rows[0].n),items:(await c.query('SELECT e.id,e.event_type,e.status,e.recipients,e.created_at,(SELECT count(*) FROM fitness.notification_receipts r WHERE r.notice_id=e.notice_id AND r.read_at IS NOT NULL) AS read_count FROM fitness.automation_events e WHERE scope=$1 ORDER BY created_at DESC,id LIMIT $2 OFFSET $3',[scope,size,(page-1)*size])).rows}})
 bad('未知自动通知操作')
}}
