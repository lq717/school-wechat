import { BusinessError } from '../core/errors'
// 与 numeric(12,3) 和修订入口共用精度约束，评分前验证，避免落库舍入改变分档。
export function isMeasurementValue(value:unknown):value is number {
  return typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=999999999&&Number(value.toFixed(3))===value
}
export function bad(message = '请求参数不正确'): never { throw new BusinessError('INVALID_ARGUMENT', message) }
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad()
  return value as Record<string, unknown>
}
export function text(value: unknown, max = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) bad()
  return value.trim()
}
export function uuid(value: unknown): string {
  const result = text(value)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result)) bad()
  return result
}
export function integer(value: unknown, min = 1, max = 1000000): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) bad()
  return value
}
export function date(value: unknown): string {
  const result = text(value, 10)
  const time=Date.parse(result+'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== result) bad('日期格式有误')
  return result
}
export function academicYear(value: unknown): number {
  const result = text(value, 9)
  if (!/^\d{4}[—-]\d{4}$/.test(result)) bad('学年格式有误')
  const start = Number(result.slice(0, 4))
  if (start < 2000 || start > 9998 || Number(result.slice(5)) !== start + 1) bad('学年须为连续两年')
  return start
}
export function timestamp(value: unknown): number {
  const result = text(value, 40)
  // 现有表单不带时区时，明确按上海时间解释。
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/.test(result) ? result : result.replace(' ', 'T') + '+08:00'
  const n = Date.parse(normalized)
  if (!Number.isFinite(n)) bad('时间格式有误')
  return n
}
export const shanghaiDay = (time = Date.now()) => new Date(time + 8 * 3600000).toISOString().slice(0, 10)
export function envelope(event: unknown) {
  const row = object(event)
  if (Object.keys(row).some(k => !['action', 'args', 'accessToken','impersonationId'].includes(k))) bad()
  const action = text(row.action, 64)
  const args = row.args === undefined ? [] : row.args
  if (!Array.isArray(args) || args.length > 6) bad()
  if (row.accessToken !== undefined && (typeof row.accessToken !== 'string' || !row.accessToken || row.accessToken.length>8192)) bad()
  if(row.impersonationId!==undefined)uuid(row.impersonationId)
  return { action, args, accessToken: row.accessToken as string | undefined,impersonationId:row.impersonationId as string|undefined }
}
