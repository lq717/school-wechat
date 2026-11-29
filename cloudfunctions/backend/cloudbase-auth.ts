import { BusinessError } from '../core/errors'
import type { AuthProvider, PlatformSession } from '../../shared/platform-auth'
export interface AuthUserManager {
  getUser(uid:string):Promise<{uid:string;username:string}|null>
  createUser(input:{uid:string;name:string;password:string}):Promise<{uid:string}>
  resetPassword(uid:string,password:string):Promise<void>
}
const unavailable=()=>new BusinessError('AUTH_SERVICE_UNAVAILABLE','认证服务暂不可用，请稍后重试')
export function createCloudBaseProvider(
  config:{baseUrl:string;clientId?:string},
  manager:AuthUserManager,
  fetcher:typeof fetch=fetch,
):AuthProvider {
  const base=new URL(config.baseUrl.replace(/\/$/,'')+'/')
  if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash)throw new BusinessError('BACKEND_NOT_CONFIGURED','CloudBase Auth 地址配置有误')
  async function request(path:string,method:string,body?:unknown,token?:string):Promise<Record<string,unknown>>{
    const url=new URL(path,base)
    if(config.clientId)url.searchParams.set('client_id',config.clientId)
    let response:Response
    try{
      response=await fetcher(url.toString(),{
        method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000),
        redirect:'error',
      })
    }catch{throw unavailable()}
    if(response.status>=500||response.status===429)throw unavailable()
    if(response.status===401||response.status===403)throw new BusinessError('UNAUTHENTICATED','平台登录已失效或账号不可用')
    let data:Record<string,unknown>
    try{data=response.status===204?{}:await response.json() as Record<string,unknown>}catch{throw unavailable()}
    if(!data||typeof data!=='object'||Array.isArray(data))throw unavailable()
    if(!response.ok||data.error){
      if(response.status===400)throw new BusinessError('UNAUTHENTICATED','账号、密码或登录凭证不正确')
      throw unavailable()
    }
    return data
  }
  function session(data:Record<string,unknown>):PlatformSession{
    if(typeof data.sub!=='string'||!data.sub||data.sub.length>64||
      typeof data.access_token!=='string'||!data.access_token||data.access_token.length>8192||
      typeof data.refresh_token!=='string'||!data.refresh_token||data.refresh_token.length>8192||
      typeof data.expires_in!=='number'||!Number.isSafeInteger(data.expires_in)||data.expires_in<1)throw unavailable()
    return {uid:data.sub,accessToken:data.access_token,refreshToken:data.refresh_token,expiresIn:data.expires_in}
  }
  return {
    async login(username,password){return session(await request('signin','POST',{username,password}))},
    async refresh(refreshToken){return session(await request('token','POST',{grant_type:'refresh_token',refresh_token:refreshToken}))},
    async verify(accessToken){
      const data=await request('user/me','GET',undefined,accessToken)
      if(typeof data.sub!=='string'||!data.sub||data.sub.length>64)throw unavailable()
      if(data.status!=='ACTIVE')throw new BusinessError('UNAUTHENTICATED','平台账号不可用')
      return {uid:data.sub}
    },
    async logout(accessToken){await request('user/signout','POST',{},accessToken)},
    async getUser(uid){
      const user=await manager.getUser(uid)
      if(!user)throw new BusinessError('NOT_FOUND','CloudBase 账号不存在')
      return user
    },
    async ensureUser(input){
      const existing=await manager.getUser(input.uid)
      if(existing){
        if(existing.username!==input.username)throw new BusinessError('CONFLICT','预录平台 UID 的用户名不一致')
        return {uid:existing.uid}
      }
      // 同一个本地预录记录始终使用同一 UID，允许失败重试，不覆盖既有平台密码。
      try{
        const created=await manager.createUser({uid:input.uid,name:input.username,password:input.password})
        if(created.uid!==input.uid)throw new BusinessError('CONFLICT','平台预录 UID 不一致')
        return created
      }catch(error){
        const reconciled=await manager.getUser(input.uid)
        if(reconciled&&reconciled.username===input.username)return {uid:reconciled.uid}
        throw error
      }
    },
    resetPassword:(uid,password)=>manager.resetPassword(uid,password),
  }
}

