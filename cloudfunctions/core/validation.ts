import type { AppointmentCommand } from '../../shared/contracts'
import { BusinessError } from './errors'

function invalid(): never {
  throw new BusinessError('INVALID_ARGUMENT', '请求参数不正确')
}
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}
function keys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some(key => !allowed.includes(key))) invalid()
}
function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value)) invalid()
  return value
}
export function parseAppointmentCommand(value: unknown): AppointmentCommand {
  const event = object(value)
  keys(event, ['action', 'input'])
  const input = object(event.input)
  const requestId = identifier(input.requestId)
  switch (event.action) {
    case 'createBooking':
      keys(input, ['requestId', 'slotId'])
      return { action: event.action, input: { requestId, slotId: identifier(input.slotId) } }
    case 'cancelBooking':
    case 'abandonBooking':
    case 'rescheduleBooking': {
      const hasTarget = event.action === 'rescheduleBooking'
      keys(input, ['requestId', 'bookingId', 'expectedVersion', ...(hasTarget ? ['slotId'] : [])])
      const bookingId = identifier(input.bookingId)
      const version = input.expectedVersion
      if (version !== undefined && (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1)) invalid()
      const common = version === undefined ? { requestId, bookingId }
        : { requestId, bookingId, expectedVersion: version }
      return event.action === 'rescheduleBooking'
        ? { action: 'rescheduleBooking', input: { ...common, slotId: identifier(input.slotId) } }
        : { action: event.action, input: common }
    }
    default: return invalid()
  }
}
