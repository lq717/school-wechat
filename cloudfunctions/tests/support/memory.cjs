// 仅用于本地测试：串行 copy-on-write 事务。不能证明 PostgreSQL 多连接锁行为。
const { structuredClone } = globalThis
const { checkInDeadline } = require('../../dist/.build/shared/booking')
exports.createMemoryStore = (sessions, clock) => {
  let state = { sessions: structuredClone(sessions), bookings: [], events: [], requests: {} }
  let queue = Promise.resolve()
  return {
    snapshot: () => structuredClone(state),
    transaction(work) {
      const pending = queue.then(async () => {
        const draft = structuredClone(state)
        const isExpired = (booking, session) => booking.status === 'reserved' &&
          clock() >= checkInDeadline(session.startAt, session.endAt, booking.backfillAt)
        const isOccupied = (booking, session) => booking.status !== 'cancelled' && !isExpired(booking, session)
        const tx = {
          async lockRequest() {},
          async lockStudent() {},
          async lockSessions() {},
          async now() { return clock() },
          async getRequest(key) { return structuredClone(draft.requests[key] || null) },
          async putRequest(key, response) { draft.requests[key] = structuredClone(response) },
          async getSession(id) { return structuredClone(draft.sessions.find(x => x.id === id) || null) },
          async assertEligible() {},
          async getBooking(id) { return structuredClone(draft.bookings.find(x => x.id === id) || null) },
          async findActive(studentId, roundId) {
            return structuredClone(draft.bookings.find(x => x.studentId === studentId &&
              x.roundId === roundId && ['reserved', 'checked_in'].includes(x.status)) || null)
          },
          async hasApprovedExemption() { return false },
          async countOccupied(sessionId) {
            const session = draft.sessions.find(x => x.id === sessionId)
            return draft.bookings.filter(x => x.sessionId === sessionId && isOccupied(x, session)).length
          },
          async backfillRemaining(sessionId) {
            const session = draft.sessions.find(x => x.id === sessionId)
            const bookings = draft.bookings.filter(x => x.sessionId === sessionId)
            const released = bookings.filter(x => x.backfillAt === undefined &&
              (isExpired(x, session) || x.cancelReason === 'timeout' ||
                (x.status === 'cancelled' && x.updatedAt >= session.bookingDeadline))).length
            const used = bookings.filter(x => x.backfillAt !== undefined && isOccupied(x, session)).length
            return Math.max(0, Math.min(session.capacity - await tx.countOccupied(sessionId), released - used))
          },
          async countStudentCancellations(studentId, roundId) {
            return draft.bookings.filter(x => x.studentId === studentId && x.roundId === roundId && x.cancelReason === 'student').length
          },
          async expireBooking(bookingId) {
            const booking = draft.bookings.find(x => x.id === bookingId)
            const session = draft.sessions.find(x => x.id === booking.sessionId)
            if (isExpired(booking, session)) {
              const deadline = checkInDeadline(session.startAt, session.endAt, booking.backfillAt)
              Object.assign(booking, { status: 'cancelled', cancelReason: 'timeout', version: booking.version + 1, updatedAt: deadline })
              draft.events.push({bookingId, action:'timeout', occurredAt:deadline})
            }
          },
          async insertBooking(booking) { draft.bookings.push(structuredClone(booking)) },
          async updateBooking(booking, expectedVersion) {
            const index = draft.bookings.findIndex(x => x.id === booking.id && x.version === expectedVersion)
            if (index < 0) throw new Error('test store: version conflict')
            draft.bookings[index] = structuredClone(booking)
          },
          async appendEvent(event) { draft.events.push(structuredClone(event)) },
        }
        const result = await work(tx)
        state = draft
        return structuredClone(result)
      })
      queue = pending.then(() => {}, () => {})
      return pending
    },
  }
}
