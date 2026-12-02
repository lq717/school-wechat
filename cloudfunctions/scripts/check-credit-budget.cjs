// 只读账期与资源点用量检查；不发送通知、不创建定时任务或购买资源。
const fs=require('node:fs'),path=require('node:path')
const {managementClient}=require('./business-admin.cjs')
async function main(){
 const config=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../deployment/plan-b.json'),'utf8'))
 const client=managementClient(),EnvId=config.environmentId
 const circle=await client.DescribeEnvAccountCircle({EnvId})
 if(!circle.StartTime||!circle.EndTime)throw Object.assign(new Error(),{code:'BILLING_PERIOD_UNAVAILABLE'})
 const usage=await client.DescribeCreditsUsageDetail({EnvId,StartDate:circle.StartTime.slice(0,10),EndDate:circle.EndTime.slice(0,10),NeedUsageDetails:false,Modules:['FLEXDB','TDSQL','PostgreSQL','SCF','CBF','EKS','COS','AI','Token','HOSTING','Auth','Gateway','Workflow','CLS','EO','STORAGE_EO','CI','VM','Other']})
 if(!Array.isArray(usage.Usages))throw Object.assign(new Error(),{code:'BILLING_USAGE_UNAVAILABLE'})
 const total=config.cost.monthlyPoints,used=usage.Usages.reduce((n,m)=>n+Number(m.CreditsValue||0),0)
 if(!(Number.isFinite(total)&&total>0&&Number.isFinite(used)&&used>=0))throw Object.assign(new Error(),{code:'BILLING_VALUE_INVALID'})
 const percent=used/total*100,end=Date.parse(circle.EndTime.replace(' ','T')+'+08:00')
 if(!Number.isFinite(end))throw Object.assign(new Error(),{code:'BILLING_TIME_INVALID'})
 const thresholds=config.cost.alertConsumedPercent.map(value=>({percent:value,points:total*value/100,reached:percent>=value}))
 const remainingHours=Math.max(0,(end-Date.now())/3600000),databaseRemaining=remainingHours*config.cost.databasePointsPerHour
 const result={envId:EnvId,observedAt:new Date().toISOString(),periodStart:circle.StartTime,periodEnd:circle.EndTime,periodTimeZone:'Asia/Shanghai',totalPoints:total,reportedUsedPoints:Math.round(used*100)/100,reportedUsedPercent:Math.round(percent*100)/100,reportedRemainingPoints:Math.round((total-used)*100)/100,thresholds,severity:percent>=95?'critical':percent>=90?'high':percent>=80?'warning':'normal',databaseOnlyRemainingEstimate:Math.round(databaseRemaining),remainingAfterReportedUsageAndFutureDatabaseEstimate:Math.round(total-used-databaseRemaining),estimateIncludesFutureOtherServices:false,usageMayBeDelayed:true,notificationSent:false,automaticallyScheduled:false,requestIds:[circle.RequestId,usage.RequestId]}
 fs.writeFileSync(path.resolve(__dirname,'../../docs/credit-budget-result-2026-11-29.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result))
}
main().catch(e=>{console.error(JSON.stringify({success:false,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:'BUDGET_CHECK_FAILED',requestId:e.requestId}));process.exitCode=1})
