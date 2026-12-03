import {randomUUID} from 'node:crypto'
import {systemAdministrator,type Actor} from './models'
import {transaction,type SqlPool} from './sql'
import {object,text,integer,bad} from './validation'
import type {ModelConnectionResult} from '../../shared/ai-settings'

export async function testModelConnection(pool:SqlPool,actor:Actor,input:unknown,
 deps:{request?:typeof fetch;env?:NodeJS.ProcessEnv}={}):Promise<ModelConnectionResult>{
 systemAdministrator(actor)
 const q=object(input),provider=text(q.provider),model=text(q.model,100),secretRef=text(q.secretRef,80)
 if(!['openai-compatible','ollama'].includes(provider)||!/^FITNESS_LLM_[A-Z0-9_]+$/.test(secretRef))bad('模型类型或密钥引用不正确')
 let url:URL;try{url=new URL(text(q.endpoint,500))}catch{bad('请填写完整的接口基础地址')}
 if(url.username||url.password||url.search||url.hash||!['https:','http:'].includes(url.protocol)||(provider!=='ollama'&&url.protocol!=='https:'))bad('接口地址格式不正确')
 const env=deps.env||process.env
 const origins=(env.FITNESS_LLM_ALLOWED_ORIGINS||'https://api.openai.com,https://api.deepseek.com').split(',').map(s=>s.trim()).filter(Boolean)
 if(!origins.includes(url.origin))return {ok:false,model,elapsedMs:0,message:'此接口地址尚未加入服务端模型地址白名单，请联系部署人员配置。'}
 const key=env[secretRef]
 if(provider!=='ollama'&&!key)return {ok:false,model,elapsedMs:0,message:'服务端尚未配置所选密钥引用，请联系部署人员配置。'}
 const timeout=Math.min(integer(q.timeoutSeconds,5,180),25)
 const admitted=await transaction(pool,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['model-test:'+actor.accountId])
  const recent=(await c.query("SELECT 1 FROM fitness.admin_events WHERE actor_id=$1 AND action='ai_connection_test' AND occurred_at>clock_timestamp()-interval '10 seconds' LIMIT 1",[actor.accountId])).rows.length
  if(recent)return false
  await c.query("INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES($1,$2,'ai_connection_test',$2)",[randomUUID(),actor.accountId]);return true
 })
 if(!admitted)return {ok:false,model,elapsedMs:0,message:'测试过于频繁，请等待10秒后再试。'}
 const base=url.pathname.replace(/\/$/,'')
 url.pathname=provider==='ollama'?(base.endsWith('/api')?base+'/chat':base+'/api/chat'):(base?base+'/chat/completions':'/v1/chat/completions')
 const start=Date.now(),result=(ok:boolean,message:string)=>({ok,message,model,elapsedMs:Date.now()-start})
 try{
  const response=await (deps.request||fetch)(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout*1000),
   headers:{'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{})},
   body:JSON.stringify({model,messages:[{role:'user',content:'Reply only OK.'}],stream:false,...(provider==='ollama'?{options:{num_predict:16}}:{max_tokens:16})})})
  if(!response.ok){await response.body?.cancel();return result(false,({401:'认证失败，请检查服务端密钥。',403:'模型服务拒绝访问，请检查权限。',404:'接口或模型不存在，请检查地址和模型名称。',429:'模型服务限流或余额不足，请稍后重试。'} as Record<number,string>)[response.status]||'模型服务返回错误（HTTP '+response.status+'），请检查服务状态和参数。')}
  const reader=response.body?.getReader();if(!reader)return result(false,'模型服务未返回有效内容。')
  const chunks:Uint8Array[]=[];let size=0
  try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>65536){await reader.cancel();return result(false,'模型响应过大，无法确认连接。')}chunks.push(part.value)}}finally{reader.releaseLock()}
  const value=JSON.parse(Buffer.concat(chunks).toString()) as {choices?:{message?:{content?:unknown}}[];message?:{content?:unknown}}
  const content=provider==='ollama'?value.message?.content:value.choices?.[0]?.message?.content
  return typeof content==='string'&&content.trim()?result(true,'连接成功，模型已返回有效回复。'):result(false,'接口可访问，但未返回有效的模型回复，请检查模型及接口协议。')
 }catch(error){return result(false,error instanceof Error&&['TimeoutError','AbortError'].includes(error.name)?'测试超时，请检查模型服务或稍后重试。':'连接失败，请检查服务端网络、接口地址和响应协议。')}
}
