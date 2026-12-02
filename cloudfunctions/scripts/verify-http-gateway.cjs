// 固定只读业务动作与无效认证测试；不加载任何本机秘密，不写业务数据。
const base='https://sports-project-dev-d0c0vbf2ec085-1318275899.ap-shanghai.app.tcloudbase.com'
const origin='https://sports-project-dev-d0c0vbf2ec085-1318275899.tcloudbaseapp.com'
const actions={auth:'getSession',appointment:'getSlots',checkin:'getSessions',fitness:'getReports',admin:'getOverview'}
const results=[]
function passed(name,test,result){
 if(result.networkError)return false
 if(test==='trusted_preflight')return result.status===204&&result.allowOrigin===origin&&/POST/i.test(result.allowMethods||'')&&/authorization/i.test(result.allowHeaders||'')
 if(test==='untrusted_preflight')return !result.allowOrigin
 if(test==='get_not_allowed')return result.status===405&&result.code==='INVALID_ARGUMENT'
 if(test==='login_missing_arguments'||test==='invalid_json')return result.status===200&&result.code==='INVALID_ARGUMENT'
 if(name==='auth')return result.status===200&&result.code==='UNAUTHENTICATED'&&!result.businessSuccess
 return [401,403].includes(result.status)&&!result.businessSuccess
}
async function probe(name,test,init){
 const start=Date.now()
 try{
  const response=await fetch(base+'/'+name,{...init,redirect:'manual',signal:AbortSignal.timeout(15000)})
  const raw=await response.text();let body
  try{body=JSON.parse(raw)}catch{}
  const code=body?.error?.code||body?.code||body?.error_code||body?.Error?.Code||null
  const message=body?.error?.message||body?.message||body?.error_description||null
  const result={route:'/'+name,test,status:response.status,code,message:typeof message==='string'?message.slice(0,240):null,
   businessSuccess:body?.success===true,contentType:response.headers.get('content-type'),
   allowOrigin:response.headers.get('access-control-allow-origin'),allowMethods:response.headers.get('access-control-allow-methods'),allowHeaders:response.headers.get('access-control-allow-headers'),
   requestId:response.headers.get('x-request-id')||response.headers.get('x-cloudbase-request-id'),durationMs:Date.now()-start}
  result.passed=passed(name,test,result);results.push(result)
  console.log(JSON.stringify(result));return result
 }catch(error){const result={route:'/'+name,test,networkError:error.name||'REQUEST_FAILED',durationMs:Date.now()-start,passed:false};results.push(result);console.log(JSON.stringify(result));return result}
}
async function main(){
 const flag=process.argv.indexOf('--route'),routes=flag>=0?[process.argv[flag+1]]:Object.keys(actions)
 if(routes.some(name=>!Object.hasOwn(actions,name)))throw new Error('Fixed routes only')
 for(const name of routes){
  const headers={'content-type':'application/json',origin},body=JSON.stringify({action:actions[name],args:[]})
  await probe(name,'no_token',{method:'POST',headers,body})
  await probe(name,'invalid_token',{method:'POST',headers:{...headers,authorization:'Bearer gateway-diagnostic-invalid-token'},body})
  await probe(name,'trusted_preflight',{method:'OPTIONS',headers:{origin,'access-control-request-method':'POST','access-control-request-headers':'content-type,authorization'}})
  await probe(name,'untrusted_preflight',{method:'OPTIONS',headers:{origin:'https://untrusted.example.invalid','access-control-request-method':'POST','access-control-request-headers':'content-type,authorization'}})
  if(name==='auth'){
   await probe(name,'login_missing_arguments',{method:'POST',headers,body:JSON.stringify({action:'login',args:[]})})
   await probe(name,'invalid_json',{method:'POST',headers,body:'{'})
   await probe(name,'get_not_allowed',{method:'GET',headers:{origin}})
  }
 }
 const summary={total:results.length,passed:results.filter(r=>r.passed).length,failed:results.filter(r=>!r.passed).length}
 if(process.argv.includes('--save-report'))require('node:fs').writeFileSync(require('node:path').resolve(__dirname,'../../docs/http-gateway-results-2026-11-28.json'),JSON.stringify({base,origin,summary,results},null,2)+'\n')
 console.log(JSON.stringify({summary}));if(summary.failed)process.exitCode=1
}
main().catch(()=>{console.error('Gateway verification configuration failed');process.exitCode=1})
