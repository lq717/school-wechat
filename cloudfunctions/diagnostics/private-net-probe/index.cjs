// 临时 Event Function；忽略调用参数，目标固定，不输出 event/context/环境变量。
const net=require('node:net')
const tls=require('node:tls')
const fs=require('node:fs')
const {performance}=require('node:perf_hooks')
const HOST='172.17.0.12',PORT=5432
const AUTH='https://sports-project-dev-d0c0vbf2ec085.api.tcloudbasegateway.com/auth/v1/user/me'
function errorCode(error){
  const code=error?.code
  return typeof code==='string'&&/^[A-Z0-9_]{1,64}$/.test(code)?code:'PROBE_FAILED'
}
async function timed(work){
  const start=performance.now()
  try{return {...await work(),durationMs:Math.round(performance.now()-start)}}
  catch(error){return {success:false,code:errorCode(error),durationMs:Math.round(performance.now()-start)}}
}
// PostgreSQL SSLRequest不带用户名密码，不启动业务SQL；服务器拒绝SSL时立即断开。
function probeTls(){return new Promise((resolve,reject)=>{
  let socket,secure,done=false,tcpConnected=false
  const finish=(error,result)=>{
    if(done)return;done=true;clearTimeout(timer)
    if(secure)secure.destroy()
    if(socket)socket.destroy()
    if(error)resolve({success:false,tcpConnected,code:errorCode(error)})
    else resolve(result)
  }
  const timer=setTimeout(()=>finish({code:'PROBE_TIMEOUT'}),5000)
  try{
    const ca=process.env.PGSSLROOTCERT?fs.readFileSync(process.env.PGSSLROOTCERT):undefined
    socket=net.createConnection({host:HOST,port:PORT})
    socket.once('error',error=>finish(error))
    socket.once('connect',()=>{
      tcpConnected=true
      const request=Buffer.alloc(8);request.writeInt32BE(8,0);request.writeInt32BE(80877103,4)
      socket.write(request)
    })
    socket.once('data',data=>{
      if(data.length!==1||data[0]!==83){
        finish(null,{success:false,tcpConnected,sslSupported:data.length===1&&data[0]===78?false:null,
          code:data.length===1&&data[0]===78?'PG_SSL_UNSUPPORTED':'PG_SSL_RESPONSE_INVALID'})
        return
      }
      secure=tls.connect({socket,host:HOST,rejectUnauthorized:true,minVersion:'TLSv1.2',
        ...(ca?{ca}:{}),...(process.env.PG_TLS_SERVERNAME?{servername:process.env.PG_TLS_SERVERNAME}:{})},()=>{
        const cert=secure.getPeerCertificate()
        const identityError=tls.checkServerIdentity(HOST,cert)
        if(identityError){finish(identityError);return}
        finish(null,{success:secure.authorized===true,tcpConnected,sslSupported:true,
          tlsAuthorized:secure.authorized===true,addressMatched:true,protocol:secure.getProtocol(),
          fingerprint256:cert.fingerprint256,subjectAltName:cert.subjectaltname,
          certificateValidFrom:cert.valid_from,certificateValidTo:cert.valid_to})
      })
      secure.once('error',error=>finish(error))
    })
  }catch(error){finish(error)}
})}
async function probeAuth(){
  const response=await fetch(AUTH,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000)})
  if(response.body)await response.body.cancel()
  return {success:[401,403].includes(response.status),httpsReachable:true,status:response.status,
    expectedUnauthenticated:[401,403].includes(response.status),loginVerified:false}
}
async function main(){
  if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')return {success:false,code:'UNSAFE_TLS_ENVIRONMENT'}
  const start=performance.now()
  const [transport,auth]=await Promise.all([timed(probeTls),timed(probeAuth)])
  let select={success:false,skipped:true,code:'DATABASE_CREDENTIALS_NOT_CONFIGURED'}
  if(process.env.DATABASE_URL){
    select=transport.success?await timed(async()=>require('./scripts/verify-private-pg.cjs').runSelect()):
      {success:false,skipped:true,code:'TLS_NOT_VERIFIED'}
  }
  return {success:transport.success&&auth.success&&select.success,nodeVersion:process.version,
    transport,auth,select,durationMs:Math.round(performance.now()-start)}
}
exports.main=main
exports.errorCode=errorCode
