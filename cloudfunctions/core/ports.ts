import type { BookingEvent, BookingRecord, MutationResult, SessionRecord } from '../../shared/booking'

export interface IdempotentResult {
  fingerprint: string
  result: MutationResult
}
export interface BookingTransaction {
  // 此接口的所有操作必须在同一事务连接执行。锁持有到提交/回滚。
  lockRequest(accountId: string, action: string, requestId: string): Promise<void>
  lockStudent(studentId: string): Promise<void>
  lockSessions(ids: string[]): Promise<void>
  assertEligible(studentId:string,sessionId:string):Promise<void>
  now(): Promise<number>
  getRequest(key: string): Promise<IdempotentResult | null>
  putRequest(key: string, response: IdempotentResult): Promise<void>
  getSession(id: string): Promise<SessionRecord | null>
  getBooking(id: string, forUpdate?: boolean): Promise<BookingRecord | null>
  findActive(studentId: string, roundId: string): Promise<BookingRecord | null>
  hasApprovedExemption(studentId: string, roundId: string): Promise<boolean>
  countOccupied(sessionId: string): Promise<number>
  backfillRemaining(sessionId: string): Promise<number>
  countStudentCancellations(studentId: string, roundId: string): Promise<number>
  expireBooking(bookingId: string): Promise<void>
  insertBooking(booking: BookingRecord): Promise<void>
  updateBooking(booking: BookingRecord, expectedVersion: number): Promise<void>
  appendEvent(event: BookingEvent): Promise<void>
}
export interface BookingStore {
  // 回调成功后原子提交；抛错回滚业务、事件、幂等记录。不得在回调外提交部分写入。
  transaction<T>(work: (tx: BookingTransaction) => Promise<T>): Promise<T>
}
export interface Issuer {
  id(): string
  // 实际适配器必须用服务端高熵凭证和 SHA-256 摘要。
  credential(): { value: string; hash: string; encrypted?: string }
}
