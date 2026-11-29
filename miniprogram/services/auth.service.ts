import type { Student } from '../models/fitness'
import { callCloud, savePlatformSession, clearPlatformSession, getAccessToken,clearImpersonation } from './cloud-client'
export interface LoginResult { accessToken: string; refreshToken: string; expiresAt: number; student: Student | null; roles: string[] }
export const authService = {
  async login(account: string, password: string, role: string): Promise<void> {
    const result = await callCloud<LoginResult>('auth', 'login', [account, password])
    if(role!=='super'&&result.roles.includes('super_administrator')){
      await callCloud('auth','logout',[],result.accessToken).catch(()=>{})
      clearPlatformSession()
      throw new Error('请通过“校园体测”标题三击入口登录超级管理员')
    }
    if (role==='super'?!result.roles.includes('super_administrator'):role === 'admin' ? !result.roles.some(value => ['administrator', 'checkin_staff'].includes(value)) : !result.student) {
      await callCloud('auth', 'logout', [], result.accessToken).catch(() => {})
      throw new Error(role==='super'?'该账号没有超级管理员权限':role === 'admin' ? '该账号没有现场管理权限' : '该账号未关联学生名单，请联系管理员')
    }
    clearImpersonation()
    savePlatformSession(result)
  },
  async logout() {
    const token = getAccessToken()
    clearPlatformSession()
    if (token) await callCloud('auth', 'logout', [], token)
  },
}


