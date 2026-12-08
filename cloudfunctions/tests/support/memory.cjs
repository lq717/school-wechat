// 仅用于本地测试：串行 copy-on-write 事务。不能证明 PostgreSQL 多连接锁行为。
const { structuredClone } = globalThis
exports.createMemoryStore = (sessions, clock) => {
  let state = { sessions: structuredClone(sessions), bookings: [], events: [], requests: {} }
  let queue = Promise.resolve()
  return {
    snapshot: () => structuredClone(state),
    transaction(work) {
      const pending = queue.then(async () => {
        const draft = structuredClone(state)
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
            return draft.bookings.filter(x => x.sessionId === sessionId && x.status !== 'cancelled').length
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
