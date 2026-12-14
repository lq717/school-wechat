// Loopback-only preview. Validates report ownership through the real local backend.
const http=require('node:http'),{createPreview,createAdvicePreview}=require('./analysis-preview.cjs')
const server=http.createServer(async(req,res)=>{
 res.setHeader('content-type','application/json')
 if(!['127.0.0.1:5210','localhost:5210'].includes(req.headers.host)){res.writeHead(403).end();return}
 if(req.method==='GET'){res.end(JSON.stringify({analysisPreview:true}));return}
 try{
  let body='';for await(const chunk of req){body+=chunk;if(body.length>16384)throw Error('Request too large')}
  const event=JSON.parse(body)
  if(req.method!=='POST'||req.url!=='/fitness'||!['getMyAnalysis','getMyAdvice','getAdviceStatus'].includes(event.action))throw Error('Unknown preview action')
  const result=await(await fetch('http://127.0.0.1:5200/fitness',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...event,action:'getReport'})})).json()
  if(!result.success){res.end(JSON.stringify(result));return}
  if(event.action==='getAdviceStatus'){res.end(JSON.stringify({success:true,data:createAdvicePreview(result.data)}));return}
  const fixture=createPreview(result.data)
  res.end(JSON.stringify({success:true,data:event.action==='getMyAnalysis'?fixture.分析:fixture.建议}))
 }catch{res.writeHead(500).end(JSON.stringify({success:false,error:{code:'INTERNAL_ERROR',message:'本地分析测试服务异常'}}))}
})
server.listen(5210,'127.0.0.1',()=>console.log('Analysis preview ready at http://127.0.0.1:5210'))
