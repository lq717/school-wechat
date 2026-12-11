import type { BookingRecord, MutationResult, SessionRecord, StudentActor } from '../../shared/booking'
import { checkInDeadline, studentCancellationLimit } from '../../shared/booking'
import type { AppointmentCommand } from '../../shared/contracts'
import type { BookingStore, BookingTransaction, Issuer } from './ports'
import { BusinessError } from './errors'
import { parseAppointmentCommand } from './validation'

async function session(tx: BookingTransaction, id: string): Promise<SessionRecord> {
  const row = await tx.getSession(id)
  if (!row) throw new BusinessError('NOT_FOUND', '场次不存在')
  return row
}
async function available(tx: BookingTransaction, target: SessionRecord, now: number) {
  if (target.state !== 'open') throw new BusinessError('SESSION_UNAVAILABLE', '场次暂不可预约')
  if(target.bookingOpenAt!==undefined&&now<target.bookingOpenAt)throw new BusinessError('SESSION_UNAVAILABLE','预约尚未开放')
  if (now >= target.bookingDeadline) {
    if (now >= target.endAt || await tx.backfillRemaining(target.id) <= 0)
      throw new BusinessError('BOOKING_DEADLINE_PASSED', '预约已截止或补位名额已满')
    return now
  }
  if (await tx.countOccupied(target.id) >= target.capacity) throw new BusinessError('SESSION_FULL', '场次已约满')
  return undefined
}
function own(booking: BookingRecord | null, actor: StudentActor): BookingRecord {
  // 不向其他学生暴露该预约是否存在。
  if (!booking || booking.studentId !== actor.studentId) throw new BusinessError('NOT_FOUND', '预约不存在')
  return booking
}
export function createAppointmentCore(store: BookingStore, issuer: Issuer) {
  return {
    async execute(actor: StudentActor, value: AppointmentCommand): Promise<MutationResult> {
      if (!actor.accountId) throw new BusinessError('UNAUTHENTICATED', '请先登录')
      if (!actor.studentId) throw new BusinessError('STUDENT_NOT_BOUND', '请先关联学生身份')
      const command = parseAppointmentCommand(value)
      const { action, input } = command
      const key = JSON.stringify([actor.accountId, action, input.requestId])
      const fingerprint = JSON.stringify([
        actor.studentId, action,
        'bookingId' in input ? input.bookingId : null,
        'slotId' in input ? input.slotId : null,
        'expectedVersion' in input ? input.expectedVersion : null,
      ])
      return store.transaction(async tx => {
        await tx.lockRequest(actor.accountId, action, input.requestId)
        const previous = await tx.getRequest(key)
        if (previous) {
          if (previous.fingerprint !== fingerprint) throw new BusinessError('IDEMPOTENCY_CONFLICT', '请求标识已用于其他内容')
          return previous.result
        }
        await tx.lockStudent(actor.studentId)
        let booking: BookingRecord
        let credential: string | null = null
        let fromSessionId: string | null = null
        let eventAction: 'create' | 'cancel' | 'reschedule' | 'withdraw'
        let now: number
        if (command.action === 'createBooking') {
          const active=await tx.findActive(actor.studentId,(await session(tx,command.input.slotId)).roundId)
          await tx.lockSessions([...new Set([command.input.slotId,...(active?[active.sessionId]:[])])].sort())
          if (active?.status === 'reserved') await tx.expireBooking(active.id)
          const target = await session(tx, command.input.slotId)
          await tx.assertEligible(actor.studentId,target.id)
          now = await tx.now()
          if (await tx.findActive(actor.studentId, target.roundId)) throw new BusinessError('DUPLICATE_BOOKING', '本轮已有有效预约，请改约')
          if(await tx.hasApprovedExemption(actor.studentId,target.roundId))throw new BusinessError('EXEMPT_STATE_CONFLICT','本轮已通过免测，无需预约')
          const backfillAt = await available(tx, target, now)
          const issued = issuer.credential()
          credential = issued.value
          booking = {
            id: issuer.id(), studentId: actor.studentId, roundId: target.roundId,
            sessionId: target.id, status: 'reserved', credentialHash: issued.hash,
            version: 1, createdAt: now, updatedAt: now,
            ...(backfillAt !== undefined ? { backfillAt } : {}),
            ...(issued.encrypted ? { credentialCiphertext: issued.encrypted } : {}),
          }
          await tx.insertBooking(booking)
          eventAction = 'create'
        } else {
          const initial = own(await tx.getBooking(command.input.bookingId), actor)
          const targetId = command.action === 'rescheduleBooking' ? command.input.slotId : initial.sessionId
          await tx.lockSessions([...new Set([initial.sessionId, targetId])].sort())
          booking = own(await tx.getBooking(initial.id, true), actor)
          if (booking.sessionId !== initial.sessionId) throw new BusinessError('VERSION_CONFLICT', '预约已变更，请刷新')
          const expected = command.input.expectedVersion
          if (expected !== undefined && booking.version !== expected) throw new BusinessError('VERSION_CONFLICT', '预约已变更，请刷新')
          if (booking.status !== 'reserved') throw new BusinessError('BOOKING_STATE_CONFLICT', '当前预约状态不支持此操作')
          const original = await session(tx, booking.sessionId)
          now = await tx.now()
          if (now >= checkInDeadline(original.startAt, original.endAt, booking.backfillAt))
            throw new BusinessError('BOOKING_STATE_CONFLICT', '预约已超时取消，请重新预约')
          const priorVersion = booking.version
          fromSessionId = original.id
          if (command.action === 'abandonBooking') {
            if (now < original.startAt) throw new BusinessError('BOOKING_STATE_CONFLICT', '场次开始后才可放弃')
            booking = { ...booking, status: 'withdrawn' }
            eventAction = 'withdraw'
          } else {
            if (now >= original.cancelUntil) throw new BusinessError('CANCEL_DEADLINE_PASSED', '取消或改约时间已截止')
            if (command.action === 'cancelBooking') {
              if (await tx.countStudentCancellations(actor.studentId, booking.roundId) >= studentCancellationLimit)
                throw new BusinessError('CANCEL_LIMIT_REACHED', '本轮自主取消预约次数已用完')
              booking = { ...booking, status: 'cancelled', cancelReason: 'student' }
              eventAction = 'cancel'
            } else {
              const target = await session(tx, targetId)
              await tx.assertEligible(actor.studentId,target.id)
              if (target.id === original.id || target.roundId !== booking.roundId) throw new BusinessError('SESSION_UNAVAILABLE', '请选择本轮其他场次')
              if(await tx.hasApprovedExemption(actor.studentId,target.roundId))throw new BusinessError('EXEMPT_STATE_CONFLICT','本轮已通过免测，无需预约')
              const backfillAt = await available(tx, target, now)
              const issued = issuer.credential()
              credential = issued.value
              booking = { ...booking, sessionId: target.id, credentialHash: issued.hash, backfillAt }
              if (issued.encrypted) booking.credentialCiphertext = issued.encrypted
              eventAction = 'reschedule'
            }
          }
          booking = { ...booking, version: priorVersion + 1, updatedAt: now }
          await tx.updateBooking(booking, priorVersion)
        }
        await tx.appendEvent({
          id: issuer.id(), bookingId: booking.id, actorId: actor.accountId,
          action: eventAction, fromSessionId, toSessionId: booking.sessionId, occurredAt: now,
        })
        const result = { booking, credential }
        await tx.putRequest(key, { fingerprint, result })
        return result
      })
    },
  }
}
