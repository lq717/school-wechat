import { requestId } from './booking-view'
import { getPlatformSession } from '../services/cloud-client'
import { getLocalBackendUrl } from '../config/backend'
// 按平台账号和操作隔离；仅保存请求号，不保存凭证或业务响应。
function operationKey(parts: string[]): string {
  const session = getPlatformSession()
  return 'fitness-pending:' + JSON.stringify([...(getLocalBackendUrl()?['local']:[]),session?.uid || '', ...parts])
}
export function pendingRequestId(parts: string[]): string {
  const key = operationKey(parts)
  const saved: unknown = wx.getStorageSync?.(key)
  if (typeof saved === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(saved)) return saved
  const value = requestId()
  wx.setStorageSync?.(key, value)
  return value
}
export function clearPendingRequest(parts: string[]) { wx.removeStorageSync?.(operationKey(parts)) }

