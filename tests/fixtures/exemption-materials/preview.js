// Only injected by the local Vite serve plugin; excluded from production builds.
const originalFetch = window.fetch.bind(window)
window.fetch = async (...args) => {
 const response = await originalFetch(...args)
 const requestUrl = new URL(String(args[0]), location.href)
 if (!['127.0.0.1', 'localhost'].includes(requestUrl.hostname) || requestUrl.pathname !== '/admin') return response
 let body; try { body = JSON.parse(args[1]?.body || '{}') } catch { return response }
 if (!['getExemptionDetail','getExemptionPage'].includes(body.action) || !response.ok) return response
 const payload = await response.clone().json()
 if (!payload.success) return response
 const records=body.action==='getExemptionDetail'?[payload.data]:(payload.data?.items || [])
 let changed=false
 for(const application of records){
 if(application?.roundName !== '免测申请预览 · 十二月体测')continue
 changed=true
 application.attachments = application.attachments.map(file => ({...file,url: '/__local-exemption-materials/sample.pdf'}))
 application.attachments.push(...['png','jpg'].map(ext => ({id:'local-sample-'+ext,fileName:'附件预览.'+ext,mime:ext==='png'?'image/png':'image/jpeg',kind:'image',sizeBytes:12000,url:'/__local-exemption-materials/sample.'+ext})))
 }
 if(!changed)return response
 return new Response(JSON.stringify(payload), {status:response.status,headers:{'content-type':'application/json'}})
}
