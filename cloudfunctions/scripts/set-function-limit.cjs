// 已批准的函数并发上限配置。固定名单与配额；不购买预置实例，不输出凭据。
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const limits={auth:512,appointment:768,checkin:512,fitness:512,admin:512}
async function main(){
 const flag=process.argv.indexOf('--function'),name=process.argv[flag+1]
 if(flag<0||!Object.hasOwn(limits,name))throw Object.assign(new Error(),{code:'FUNCTION_NOT_ALLOWED'})
 if(!process.argv.includes('--apply')){console.log(JSON.stringify({applied:false,name,reservedMemory:limits[name]}));return}
 const c=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.config/.cloudbase/auth.json'),'utf8')).credential,current=c?.domestic||c
 if(!current?.tmpSecretId||!current?.tmpSecretKey||!current?.tmpToken)throw Object.assign(new Error(),{code:'MANAGEMENT_CREDENTIAL_UNAVAILABLE'})
 const {CommonClient}=require('tencentcloud-sdk-nodejs-common/tencentcloud/common/common_client')
 const client=new CommonClient('scf.tencentcloudapi.com','2018-04-16',{credential:{secretId:current.tmpSecretId,secretKey:current.tmpSecretKey,token:current.tmpToken},region:'ap-shanghai',profile:{httpProfile:{reqTimeout:20}}})
 const params={FunctionName:name,Namespace:'sports-project-dev-d0c0vbf2ec085'}
 const result=await client.request('PutReservedConcurrencyConfig',{...params,ReservedConcurrencyMem:limits[name]})
 console.log(JSON.stringify({configured:true,name,requestId:result.RequestId}))
 const read=await client.request('GetReservedConcurrencyConfig',params)
 console.log(JSON.stringify({name,expected:limits[name],actual:read.ReservedMem,requestId:read.RequestId}))
 if(read.ReservedMem!==limits[name])throw Object.assign(new Error(),{code:'RESERVED_LIMIT_NOT_VERIFIED'})
}
main().catch(error=>{console.error(JSON.stringify({success:false,code:typeof error.code==='string'&&/^[a-zA-Z0-9_.]{1,100}$/.test(error.code)?error.code:'LIMIT_CONFIG_FAILED',requestId:error.requestId||null}));process.exitCode=1})
