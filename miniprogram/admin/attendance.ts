import type { BookingStatus } from '../models/fitness'

// 历史入场/完测状态仅用于兼容已有记录，不作为当前签到筛选选项。
export const attendanceOptions = [
  { value: 'all', label: '全部' },
  { value: 'pending', label: '待签到' },
  { value: 'signed', label: '已签到' },
]
export function isSigned(status: BookingStatus): boolean {
  return ['checked_in', 'entered', 'completed', 'withdrawn'].includes(status)
}
export function matchesAttendance(
  status: BookingStatus,
  filter: string,
): boolean {
  return (
    filter === 'all' ||
    (filter === 'pending'
      ? status === 'reserved'
      : filter === 'signed' && isSigned(status))
  )
}
