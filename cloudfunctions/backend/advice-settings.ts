import {randomUUID} from 'node:crypto'
import {systemAdministrator, type Actor} from './models'
import {read, transaction, type Row, type SqlPool} from './sql'
import {object, text, integer, bad} from './validation'
import {BusinessError} from '../core/errors'
import type {AiSettings} from '../../shared/ai-settings'

export function settings(row: Row): AiSettings {
 return {version:Number(row.version),enabled:row.enabled===true,provider:row.provider as AiSettings['provider'],
  endpoint:String(row.endpoint),model:String(row.model),secretRef:String(row.secret_ref),delayHours:Number(row.delay_hours),
  timeoutSeconds:Number(row.timeout_seconds),maxRetries:Number(row.max_retries),template:String(row.template)}
}
export async function getAiSettings(pool:SqlPool,actor:Actor){
 systemAdministrator(actor)
 return read(pool,async c=>settings((await c.query('SELECT * FROM fitness.ai_settings WHERE id=true')).rows[0]))
}
export async function saveAiSettings(pool:SqlPool,actor:Actor,input:unknown){
 systemAdministrator(actor)
 const q=object(input),version=integer(q.version)
 if(typeof q.enabled!=='boolean'||!['openai-compatible','ollama'].includes(String(q.provider)))bad()
 const endpoint=q.endpoint===''?'':text(q.endpoint,500),model=q.model===''?'':text(q.model,100)
 if(endpoint){
  let url:URL;try{url=new URL(endpoint)}catch{bad('请填写完整的模型接口地址')}
  if(url.username||url.password||url.search||url.hash||!['https:','http:'].includes(url.protocol))bad('接口地址不应包含凭据或查询参数')
  if(url.protocol==='http:'&&q.provider!=='ollama')bad('云端模型接口需使用 HTTPS')
 }
 const secretRef=text(q.secretRef,80)
 if(!/^FITNESS_LLM_[A-Z0-9_]+$/.test(secretRef))bad('密钥引用应为 FITNESS_LLM_ 开头的环境变量名称')
 if(q.enabled&&(!endpoint||!model))bad('启用前请填写接口地址和模型名称')
 const delay=integer(q.delayHours,1,168),timeout=integer(q.timeoutSeconds,5,180),retry=integer(q.maxRetries,0,5),template=text(q.template,3000)
 return transaction(pool,async c=>{
  const row=(await c.query(`UPDATE fitness.ai_settings SET version=version+1,enabled=$2,provider=$3,endpoint=$4,model=$5,
   secret_ref=$6,delay_hours=$7,timeout_seconds=$8,max_retries=$9,template=$10,updated_at=clock_timestamp()
   WHERE id=true AND version=$1 RETURNING *`,[version,q.enabled,q.provider,endpoint,model,secretRef,delay,timeout,retry,template])).rows[0]
  if(!row)throw new BusinessError('CONFLICT','配置已更新，请刷新后重试')
  await c.query("INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES($1,$2,'ai_settings_saved',$2)",[randomUUID(),actor.accountId])
  return settings(row)
 })
}
