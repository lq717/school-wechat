// 生产上线材料检查，不作为已获用户允许的默认并发 HTTP 联调门禁。
// 只读本地配置。无 SDK、无 SQL、无资源创建或部署操作。
const fs=require('node:fs')
const path=require('node:path')
async function checkPrivateDns(host,lookup=require('node:dns').promises.lookup){
 if(!host)return false
 try{
  const {isPrivateAddress}=require('../dist/.build/cloudfunctions/backend/config')
  const addresses=await lookup(host,{all:true,verbatim:true})
  return addresses.length>0&&addresses.every(r=>isPrivateAddress(r.address))
 }catch{return false}
}
function checkDeployment(plan,env){
 const blockers=[],warnings=[]
 const d=plan.database,n=plan.network,r=plan.runtime
 if(plan.environmentId!=='sports-project-dev-d0c0vbf2ec085'||plan.region!=='ap-shanghai')blockers.push('环境或地域不匹配')
 if(d.targetTenantType!=='DEDICATED'||d.cpu!==1||d.memoryGiB!==2||d.storageGB!==20)blockers.push('目标数据库规格不匹配')
 if(d.publicAccess!==false)blockers.push('禁止开放数据库公网访问')
 if(d.verifiedTenantType!=='DEDICATED'||!d.verifiedInstanceId)blockers.push('升级完成后的实例形态和实例 ID 尚未只读核验')
 for(const field of ['vpcId','subnetId','databasePrivateHost','databasePort'])if(!n[field])blockers.push('缺少内网配置：'+field)
 if(!n.securityGroupId&&!n.platformPrivatePolicyId)blockers.push('缺少内网访问控制记录：安全组或平台私网访问策略')
 for(const field of ['privateDnsVerified','authHttpsEgressVerified','tlsVerified','runtimeRoleVerified','migrationRunnerPrivateAccessVerified'])if(n[field]!==true)blockers.push('尚未验证：'+field)
 if(d.migrationEntry!=='private-direct')blockers.push('迁移必须使用保持会话的内网直连入口')
 const expected=['auth','appointment','checkin','fitness','admin']
 if(plan.functions.length!==5||expected.some(name=>!plan.functions.some(f=>f.name===name)))blockers.push('必须定义五个业务函数')
 const validPool=Number.isSafeInteger(d.poolMax)&&d.poolMax>0
 if(!validPool||plan.functions.some(f=>!Number.isSafeInteger(f.maxInstances)||f.maxInstances<1))blockers.push('连接池或实例上限配置无效')
 if(plan.functions.some(f=>f.verifiedReservedMemoryMB!==f.memoryMB*f.maxInstances))blockers.push('云函数最大独占配额尚未按计划成功设置并读回，连接预算仅为目标值')
 const steady=plan.functions.reduce((sum,f)=>sum+f.maxInstances*(validPool?d.poolMax:0),0)
 const withDeploymentAndReserve=steady*d.deploymentOverlapFactor+d.reservedConnections
 if(!Number.isSafeInteger(d.maxConnections)||d.maxConnections<1)blockers.push('尚未取得数据库实际 max_connections，连接预算不能定案')
 else if(withDeploymentAndReserve>Math.floor(d.maxConnections*d.safeConnectionFraction))blockers.push('连接预算超出安全上限，请降低函数实例数或连接池上限')
 if(!r.supportedCloudRuntimeVerified||!r.cloudRuntimeId)blockers.push('目标云函数 Node.js 运行时尚未核验，依赖至少需要 20.19.0')
 for(const field of ['gatewayDomain','webOrigin','schoolScope'])if(!r[field])blockers.push('缺少运行配置：'+field)
 if(!r.wechatAppIdVerified)blockers.push('小程序 AppID 与云环境关联尚未核验')
 for(const name of ['DATABASE_URL','SCHOOL_SCOPE','CREDENTIAL_KEY','TCB_ENV','WECHAT_APP_ID'])if(!env[name])blockers.push('缺少服务端环境变量：'+name)
 if(env.TCB_ENV&&env.TCB_ENV!==plan.environmentId)blockers.push('TCB_ENV 与计划不一致')
 if(env.SCHOOL_SCOPE&&r.schoolScope&&env.SCHOOL_SCOPE!==r.schoolScope)blockers.push('学校标识与计划不一致')
 if(env.CREDENTIAL_KEY&&!/^[a-f0-9]{64}$/i.test(env.CREDENTIAL_KEY))blockers.push('凭证加密密钥格式无效')
 if(env.DATABASE_URL){
  try{
   const config=require('../dist/.build/cloudfunctions/backend/config')
   const options=config.poolOptionsFromEnv(env)
   const url=new URL(options.connectionString)
   const host=url.hostname.replace(/^\[|\]$/g,'')
   if(host!==n.databasePrivateHost||Number(url.port||5432)!==n.databasePort)blockers.push('连接串与已核验内网端点不一致')
   if(options.max!==d.poolMax)blockers.push('PG_POOL_MAX 与连接预算不一致')
   if(env.NODE_ENV!=='production'||env.PGSSLMODE!=='verify-full')blockers.push('部署环境必须设置 production 和 verify-full')
  }catch{blockers.push('数据库配置未通过安全检查；先构建后核对本机配置，连接串不会输出')}
 }
 if(!plan.cost.notificationRecipientsConfirmed||!plan.cost.notificationTemplateId||!plan.cost.costAlertCreatedAndTested)blockers.push('费用预警及通知接收人尚未配置并测试')
 if(!plan.monitoring.appliedAndTested||!plan.monitoring.notificationTemplateId||!plan.monitoring.postgresInstanceUid)blockers.push('数据库和云函数监控尚未绑定并测试')
 if(plan.approval?.cloudWritesRequireUserConfirmation!==true)blockers.push('必须保留逐阶段云端写入确认')
 warnings.push('此工具只检查本地材料，不证明云端已部署、内网可达或监控已生效')
 return {ready:blockers.length===0,connectionBudget:{steady,withDeploymentAndReserve},databasePoints:{days28:352*24*28,days30:352*24*30,days31:352*24*31},blockers,warnings}
}
exports.checkDeployment=checkDeployment
exports.checkPrivateDns=checkPrivateDns
if(require.main===module)(async()=>{
 const file=process.argv.slice(2).find(x=>!x.startsWith('--'))||path.resolve(__dirname,'../deployment/plan-b.json')
 try{
  const plan=JSON.parse(fs.readFileSync(file,'utf8'))
  if(process.argv.includes('--resolve-private-dns'))plan.network.privateDnsVerified=await checkPrivateDns(plan.network.databasePrivateHost)
  const result=checkDeployment(plan,process.env)
  console.log(JSON.stringify(result,null,2));process.exitCode=result.ready?0:2
 }
 catch{console.error('本地部署计划无法读取或结构不完整；没有执行任何云操作');process.exitCode=1}
})()
