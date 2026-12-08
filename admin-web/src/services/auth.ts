import { callCloud, clearPlatformSession, getAccessToken, savePlatformSession } from './cloud-client'
import { computed, shallowRef } from 'vue'
import { isSchool, type AccessContext } from '../../../shared/access'
const currentAccess=shallowRef<AccessContext|null>(null)
export const access=computed(()=>currentAccess.value)
export const schoolAccess=computed(()=>access.value?.level==='school')
interface SessionAccess { roles:string[]; access:AccessContext }
function acceptSession(result:SessionAccess) {
  if(!isSchool(result.roles)&&!(result.access?.level==='college'&&result.access.college))return false
  currentAccess.value=result.access
  return true
}
export async function login(account: string, password: string) {
  const result = await callCloud<SessionAccess & { accessToken: string; refreshToken: string; expiresAt: number }>('auth', 'login', [account, password])
  if (!acceptSession(result)) {
    await callCloud('auth', 'logout', [], result.accessToken).catch(() => {})
    throw new Error('该账号没有电脑后台权限')
  }
  savePlatformSession(result)
}
export async function restoreSession() {
  const token = getAccessToken()
  if (!token) return false
  try { const result = await callCloud<SessionAccess>('auth', 'getSession'); if(acceptSession(result))return true }
  catch { /* 恢复失败时清除旧身份与本地会话。 */ }
  currentAccess.value=null
  clearPlatformSession()
  return false
}
export async function logout() {
  const token = getAccessToken()
  clearPlatformSession()
  currentAccess.value=null
  if (token) await callCloud('auth', 'logout', [], token)
}


