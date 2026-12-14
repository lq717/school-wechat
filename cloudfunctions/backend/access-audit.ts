import {randomUUID} from 'node:crypto'
import {read,type SqlPool} from './sql'
import {systemAdministrator,type Actor} from './models'
import {object,integer,text,bad,date} from './validation'
import type {ApiResult} from '../../shared/errors'
export async function recordAccess(pool:SqlPool,actor:Actor,operation:string,result:ApiResult<unknown>){
 await read(pool,c=>c.query(`INSERT INTO fitness.access_logs(id,actor_id,actor_name,role,operation,success,error_code)
 SELECT $1,a.id,a.subject,$3,$4,$5,$6 FROM fitness.accounts a WHERE a.id=$2`,[randomUUID(),actor.accountId,actor.access?.level||'student',operation,result.success,result.success?'':result.error.code]))
}
export function accessLogPage(pool:SqlPool,actor:Actor,input:unknown){
 systemAdministrator(actor)
 const q=object(input),page=integer(q.page,1,100000),size=integer(q.pageSize,1,100),values:unknown[]=[],filters:string[]=[]
 const p=(v:unknown)=>{values.push(v);return '$'+values.length}
 // Even system accounts stay within their own platform scope.
 filters.push('actor_id IN (SELECT id FROM fitness.accounts WHERE provider_scope=(SELECT provider_scope FROM fitness.accounts WHERE id='+p(actor.accountId)+'))')
 if(q.search)filters.push("position(lower("+p(text(q.search,100))+") in lower(actor_name||' '||operation))>0")
 if(q.result){if(!['success','failure'].includes(String(q.result)))bad();filters.push('success='+p(q.result==='success'))}
 if(q.startDate)filters.push("occurred_at >= ("+p(date(q.startDate))+"::date::timestamp AT TIME ZONE 'Asia/Shanghai')")
 if(q.endDate)filters.push("occurred_at < (("+p(date(q.endDate))+"::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')")
 return read(pool,async c=>{const where=' WHERE '+filters.join(' AND ');const total=Number((await c.query('SELECT count(*) AS n FROM fitness.access_logs'+where,values)).rows[0].n);return {total,items:(await c.query('SELECT id,actor_name,role,operation,success,error_code,occurred_at FROM fitness.access_logs'+where+' ORDER BY occurred_at DESC,id LIMIT $'+(values.length+1)+' OFFSET $'+(values.length+2),[...values,size,(page-1)*size])).rows}})
}
