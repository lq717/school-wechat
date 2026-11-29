const key = 'fitness-cloudbase-session-v1'
export interface PlatformSession { accessToken: string; refreshToken: string; expiresAt: number }
export class CloudServiceError extends Error {
  constructor(public readonly code: string, message: string) { super(message) }
}
let refreshTask: Promise<string> | null = null
export function getPlatformSession(): PlatformSession | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null') as Partial<PlatformSession> | null
    return value && typeof value.accessToken === 'string' && typeof value.refreshToken === 'string' &&
      typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt) ? value as PlatformSession : null
  } catch { return null }
}
export const getAccessToken = () => getPlatformSession()?.accessToken || ''
export function savePlatformSession(session: PlatformSession) {
  if (!session.accessToken || !session.refreshToken || !Number.isFinite(session.expiresAt)) throw new Error('平台登录响应异常')
  sessionStorage.setItem(key, JSON.stringify({ accessToken: session.accessToken, refreshToken: session.refreshToken, expiresAt: session.expiresAt }))
}
export const clearPlatformSession = () => sessionStorage.removeItem(key)
async function send<T>(name: string, action: string, args: unknown[], token: string): Promise<T> {
  const base = String(import.meta.env.VITE_CLOUD_FUNCTION_BASE_URL || '').replace(/\/$/, '')
  if (!base) throw new CloudServiceError('BACKEND_NOT_CONFIGURED', '学校服务尚未配置，请设置云函数访问地址')
  const url = new URL(base)
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('云函数访问地址须使用 HTTPS')
  const response = await fetch(base + '/' + name, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ action, args }), signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) {
    if (response.status === 401 && getAccessToken() === token) clearPlatformSession()
    throw new CloudServiceError(response.status === 401 ? 'UNAUTHENTICATED' : 'NETWORK_ERROR', '服务暂不可用，请稍后重试')
  }
  const result = await response.json()
  if (!result || result.success !== true) {
    if (result?.error?.code === 'UNAUTHENTICATED' && getAccessToken() === token) clearPlatformSession()
    throw new CloudServiceError(result?.error?.code || 'INTERNAL_ERROR', result?.error?.message || '服务返回异常')
  }
  return result.data as T
}
async function accessToken(): Promise<string> {
  const session = getPlatformSession()
  if (!session) return ''
  if (session.expiresAt > Date.now() + 30000) return session.accessToken
  if (!refreshTask) {
    const current = session
    const work = send<PlatformSession>('auth', 'refresh', [current.refreshToken], '').then(result => {
      if (getPlatformSession()?.refreshToken !== current.refreshToken) throw new CloudServiceError('UNAUTHENTICATED', '登录状态已切换，请重试')
      savePlatformSession(result)
      return result.accessToken
    }).catch(error => {
      if (error instanceof CloudServiceError && error.code === 'UNAUTHENTICATED' && getPlatformSession()?.refreshToken === current.refreshToken) clearPlatformSession()
      throw error
    })
    refreshTask = work
    void work.finally(() => { if (refreshTask === work) refreshTask = null }).catch(() => {})
  }
  return refreshTask
}
export async function callCloud<T>(name: string, action: string, args: unknown[] = [], tokenOverride?: string): Promise<T> {
  const unauthenticated = name === 'auth' && ['login', 'refresh'].includes(action)
  return send<T>(name, action, args, tokenOverride !== undefined ? tokenOverride : unauthenticated ? '' : await accessToken())
}

