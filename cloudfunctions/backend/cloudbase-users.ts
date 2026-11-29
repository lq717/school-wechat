import { tcb } from 'tencentcloud-sdk-nodejs-tcb'
import { BusinessError } from '../core/errors'
import type { AuthUserManager } from './cloudbase-auth'
export function createUserManager(envId:string):AuthUserManager {
  let client:InstanceType<typeof tcb.v20180608.Client>|undefined
  function api(){
    if(client)return client
    const secretId=process.env.TENCENTCLOUD_SECRETID||process.env.TCB_MANAGER_SECRET_ID
    const secretKey=process.env.TENCENTCLOUD_SECRETKEY||process.env.TCB_MANAGER_SECRET_KEY
    const token=process.env.TENCENTCLOUD_SESSIONTOKEN||process.env.TCB_MANAGER_SESSION_TOKEN
    if(!secretId||!secretKey)throw new BusinessError('BACKEND_NOT_CONFIGURED','尚未配置平台账号管理的服务端权限')
    client=new tcb.v20180608.Client({credential:{secretId,secretKey,...(token?{token}:{})},
      region:process.env.TCB_REGION||'ap-shanghai',profile:{httpProfile:{reqTimeout:15}}})
    return client
  }
  async function safe<T>(work:()=>Promise<T>):Promise<T>{
    try{return await work()}catch(error){
      if(error instanceof BusinessError)throw error
      throw new BusinessError('AUTH_SERVICE_UNAVAILABLE','平台账号管理暂不可用，请核对服务端权限后重试')
    }
  }
  return {
    getUser:uid=>safe(async()=>{
      const response=await api().DescribeUserList({EnvId:envId,UidList:[uid],PageNo:1,PageSize:1})
      const row=response.Data?.UserList?.[0]
      if(!row)return null
      if(row.Uid!==uid||typeof row.Name!=='string')throw new BusinessError('AUTH_SERVICE_UNAVAILABLE','平台用户响应异常')
      return {uid,username:row.Name}
    }),
    createUser:input=>safe(async()=>{
      const response=await api().CreateUser({EnvId:envId,Uid:input.uid,Name:input.name,Password:input.password,Type:'externalUser',UserStatus:'ACTIVE'})
      const uid=response.Data?.Uid
      if(typeof uid!=='string'||!uid)throw new BusinessError('AUTH_SERVICE_UNAVAILABLE','平台预录账号响应异常')
      return {uid}
    }),
    resetPassword:(uid,password)=>safe(async()=>{
      const response=await api().ModifyUser({EnvId:envId,Uid:uid,Password:password})
      if(response.Data?.Success!==true)throw new BusinessError('AUTH_SERVICE_UNAVAILABLE','平台密码重置未完成')
    }),
  }
}
