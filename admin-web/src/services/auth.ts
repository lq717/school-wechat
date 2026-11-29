import { callCloud, clearPlatformSession, getAccessToken, savePlatformSession } from './cloud-client'
export async function login(account: string, password: string) {
  const result = await callCloud<{ accessToken: string; refreshToken: string; expiresAt: number; roles: string[] }>('auth', 'login', [account, password])
  if (!result.roles.includes('administrator')) {
    await callCloud('auth', 'logout', [], result.accessToken).catch(() => {})
    throw new Error('该账号没有电脑后台权限')
  }
  savePlatformSession(result)
}
export async function restoreSession() {
  const token = getAccessToken()
  if (!token) return false
  try { const result = await callCloud<{ roles: string[] }>('auth', 'getSession'); return result.roles.includes('administrator') }
  catch { return false }
}
export async function logout() {
  const token = getAccessToken()
  clearPlatformSession()
  if (token) await callCloud('auth', 'logout', [], token)
}


