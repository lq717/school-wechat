import type { AppointmentService, Booking, TestSlot } from '../../../miniprogram/models/fitness'
import { ServiceError } from '../../../miniprogram/services/service-error'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const active = (booking: Booking) => ['reserved', 'checked_in', 'entered'].indexOf(booking.status) >= 0
export function createAppointmentMock(now: () => number = Date.now): AppointmentService {
  const slots: TestSlot[] = []
  const bookings: Booking[] = []
  const requests = new Map<string, { input: string; result: Booking }>()
  for (let day = 1; day <= 5; day++) {
    for (const hour of [9, 10, 14, 15]) {
      const start = new Date(now())
      start.setDate(start.getDate() + day)
      start.setHours(hour, 0, 0, 0)
      const date = [start.getFullYear(), String(start.getMonth() + 1).padStart(2, '0'), String(start.getDate()).padStart(2, '0')].join('-')
      const full = day === 1 && hour === 10
      const paused = day === 3
      slots.push({
        id: 'slot-' + day + '-' + hour, roundId: 'round-autumn',
        date, time: String(hour).padStart(2, '0') + ':00—' + String(hour + 1).padStart(2, '0') + ':00',
        location: hour < 12 ? '海棠校区-北操场' : '海棠校区-南操场', remaining: full ? 0 : 12 + (day * hour) % 28,
        capacity: 60, status: paused ? 'paused' : full ? 'full' : 'open',
        statusText: paused ? '暂停预约' : full ? '已约满' : '可预约',
        startAt: start.toISOString(), endAt: new Date(start.getTime() + 3600000).toISOString(),
        cancelUntil: new Date(start.getTime() - 3600000).toISOString(),
        bookingDeadline: date + ' ' + String(hour - 1).padStart(2, '0') + ':00',
        checkInDeadline: date + ' ' + String(hour).padStart(2, '0') + ':30',
      })
    }
  }
  const slotById = (id: string) => {
    const slot = slots.find(row => row.id === id)
    if (!slot) throw new ServiceError('NOT_FOUND', '场次不存在，请重新选择')
    return slot
  }
  const bookingById = (id: string) => {
    const booking = bookings.find(row => row.id === id)
    if (!booking) throw new ServiceError('NOT_FOUND', '预约不存在，请返回列表')
    return booking
  }
  const allowed = (slot: TestSlot) => {
    if (slot.status !== 'open' || slot.remaining <= 0 || now() >= new Date(slot.cancelUntil).getTime())
      throw new ServiceError('CONFLICT', '该场次已不可预约，请选择其他时段')
  }
  const sync = () => {
    bookings.forEach(booking => {
      const slot = slotById(booking.slotId)
      if (booking.status === 'reserved' && now() >= new Date(slot.startAt).getTime() + 1800000) {
        booking.status = 'absent'; booking.statusText = '未到场'
      }
      const before = now() < new Date(slot.cancelUntil).getTime()
      booking.actions = {
        cancel: booking.status === 'reserved' && before,
        reschedule: booking.status === 'reserved' && before,
        abandon: booking.status === 'reserved' && now() >= new Date(slot.startAt).getTime(),
      }
    })
  }
  const mutate = (key: string, input: object, action: () => Booking): Booking => {
    if (!key.split(':').pop()) throw new ServiceError('CONFLICT', '操作标识缺失，请重试')
    const previous = requests.get(key)
    const serialized = JSON.stringify(input)
    if (previous) {
      if (previous.input !== serialized) throw new ServiceError('CONFLICT', '请求内容已变更，请重新提交')
      return clone(previous.result)
    }
    sync()
    const result = action()
    sync()
    requests.set(key, { input: serialized, result: clone(result) })
    return clone(result)
  }
  const assignSlot = (booking: Booking, slot: TestSlot) => {
    booking.slotId = slot.id; booking.date = slot.date; booking.time = slot.time; booking.location = slot.location
  }
  return {
    async getSlots() {
      sync()
      return slots.map(slot => {
        const row = clone(slot)
        if (row.status === 'open' && row.remaining <= 0) { row.status = 'full'; row.statusText = '已约满' }
        if (now() >= new Date(row.cancelUntil).getTime()) { row.status = 'closed'; row.statusText = '预约已截止' }
        return row
      })
    },
    async getSlot(id) { return (await this.getSlots()).find(slot => slot.id === id) || clone(slotById(id)) },
    async getBookings() { sync(); return clone(bookings.slice().reverse()) },
    async getBooking(id) { sync(); return clone(bookingById(id)) },
    async createBooking(input) {
      return mutate('create:' + input.requestId, input, () => {
        const slot = slotById(input.slotId)
        allowed(slot)
        if (bookings.some(row => active(row) && slotById(row.slotId).roundId === slot.roundId))
          throw new ServiceError('CONFLICT', '本轮已有预约，请到我的预约中改约')
        const booking: Booking = {
          id: 'booking-' + (bookings.length + 1), slotId: slot.id,
          roundName: new Date(now()).getFullYear() + ' 年学生体质健康测试',
          date: slot.date, time: slot.time, location: slot.location, status: 'reserved', statusText: '已预约',
          credential: 'TY' + String(now()).slice(-8) + String(bookings.length + 1).padStart(3, '0'),
          notice: '请携带学生证按时到场，向工作人员出示预约信息。',
          actions: { cancel: true, reschedule: true, abandon: false },
        }
        slot.remaining--; bookings.push(booking); return booking
      })
    },
    async cancelBooking(id, context) {
      return mutate('cancel:' + context.requestId, { id }, () => {
        const booking = bookingById(id)
        if (!booking.actions.cancel) throw new ServiceError('CONFLICT', '当前预约不可取消，请联系现场工作人员')
        slotById(booking.slotId).remaining++
        booking.status = 'cancelled'; booking.statusText = '已取消'
        return booking
      })
    },
    async rescheduleBooking(input) {
      return mutate('change:' + input.requestId, input, () => {
        const booking = bookingById(input.bookingId)
        if (!booking.actions.reschedule) throw new ServiceError('CONFLICT', '当前预约不可改约')
        const target = slotById(input.slotId), original = slotById(booking.slotId)
        allowed(target)
        if (target.id === original.id || target.roundId !== original.roundId)
          throw new ServiceError('CONFLICT', '请选择本轮其他场次')
        target.remaining--; original.remaining++; assignSlot(booking, target)
        return booking
      })
    },
    async abandonBooking(id, context) {
      return mutate('abandon:' + context.requestId, { id }, () => {
        const booking = bookingById(id)
        if (!booking.actions.abandon) throw new ServiceError('CONFLICT', '当前预约不可放弃')
        booking.status = 'withdrawn'; booking.statusText = '已放弃'
        return booking
      })
    },
  }
}
export const mockAppointmentService = createAppointmentMock()
