export type BackendBookingStatus = 'reserved' | 'checked_in' | 'cancelled' | 'absent' | 'withdrawn'
export interface SessionRecord {
  id: string
  roundId: string
  startAt: number
  endAt: number
  bookingDeadline: number
  bookingOpenAt?: number
  cancelUntil: number
  capacity: number
  state: 'open' | 'paused' | 'closed'
}
export interface BookingRecord {
  id: string
  studentId: string
  roundId: string
  sessionId: string
  status: BackendBookingStatus
  credentialHash: string
  credentialCiphertext?: string
  version: number
  createdAt: number
  updatedAt: number
}
export interface MutationResult {
  booking: BookingRecord
  credential: string | null
}
export interface StudentActor {
  accountId: string
  studentId: string
}
export interface BookingEvent {
  id: string
  bookingId: string
  actorId: string
  action: 'create' | 'cancel' | 'reschedule' | 'withdraw' | 'absent'
  fromSessionId: string | null
  toSessionId: string
  occurredAt: number
}
