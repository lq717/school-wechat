// 只更新 CLS 投递配置，不更新代码、环境变量、内存、VPC 或执行角色。
const {managementClient}=require('./business-admin.cjs')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const env='sports-project-dev-d0c0vbf2ec085',allowed=['auth','appointment','checkin','fitness','admin']
async function main(){
 const i=process.argv.indexOf('--function'),name=process.argv[i+1];if(i<0||!allowed.includes(name))throw Object.assign(new Error(),{code:'FUNCTION_NOT_ALLOWED'})
 const tcb=managementClient(),e=(await tcb.DescribeEnvs({EnvId:env})).EnvList?.find(e=>e.EnvId===env),log=e?.LogServices?.find(l=>l.LogsetName==='tcb-logset-'+env&&l.TopicName==='tcb-topic-'+env)
 if(!log?.LogsetId||!log.TopicId||log.Region!=='ap-shanghai')throw Object.assign(new Error(),{code:'ENV_LOG_PAIR_UNAVAILABLE'})
 const c=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.config/.cloudbase/auth.json'),'utf8')).credential,x=c?.domestic||c,{CommonClient}=require('tencentcloud-sdk-nodejs-common/tencentcloud/common/common_client')
 const scf=new CommonClient('scf.tencentcloudapi.com','2018-04-16',{credential:{secretId:x.tmpSecretId,secretKey:x.tmpSecretKey,token:x.tmpToken},region:'ap-shanghai',profile:{httpProfile:{reqTimeout:20}}}),params={FunctionName:name,Namespace:env,ShowCode:'FALSE'}
 const previous=await scf.request('GetFunction',params),matches=r=>r.ClsLogsetId===log.LogsetId&&r.ClsTopicId===log.TopicId
 if(matches(previous)){console.log(JSON.stringify({name,logBindingVerified:true,reused:true}));return}
 if(!process.argv.includes('--apply')){console.log(JSON.stringify({name,prepared:true,currentLogBindingPresent:!!previous.ClsTopicId,logsetId:log.LogsetId,topicId:log.TopicId}));return}
 const changed=await tcb.UpdateFunctionConfiguration({EnvId:env,FunctionName:name,ClsLogsetId:log.LogsetId,ClsTopicId:log.TopicId})
 console.log(JSON.stringify({name,logConfigurationSubmitted:true,requestId:changed.RequestId}))
 for(let n=0;n<30;n++){
  const current=await scf.request('GetFunction',params)
  if(current.Status==='Active'&&matches(current)){
   if(current.MemorySize!==previous.MemorySize||current.Role!==previous.Role||current.Runtime!==previous.Runtime||current.Timeout!==previous.Timeout)throw Object.assign(new Error(),{code:'UNEXPECTED_FUNCTION_SETTING_CHANGE'})
   console.log(JSON.stringify({name,logBindingVerified:true,status:current.Status,requestId:current.RequestId}));return
  }
  if(['Failed','CreateFailed','UpdateFailed'].includes(current.Status))throw Object.assign(new Error(),{code:'FUNCTION_LOG_CONFIG_FAILED'})
  await new Promise(resolve=>setTimeout(resolve,1500))
 }
 throw Object.assign(new Error(),{code:'LOG_CONFIG_READBACK_TIMEOUT'})
}
main().catch(e=>{console.error(JSON.stringify({success:false,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:'LOG_CONFIG_FAILED',requestId:e.requestId}));process.exitCode=1})
