import {emitSystemNotice,studentReceivers} from './system-events'
import { BusinessError } from '../core/errors'
import type { BookingStore, BookingTransaction, IdempotentResult } from '../core/ports'
import type { BookingRecord } from '../../shared/booking'
import { hash } from './crypto'
import {sessionEligibility} from './colleges'
export type Row = Record<string, unknown>
export interface SqlResult { rows: Row[]; rowCount: number | null }
export interface SqlClient {
  query(text: string, values?: unknown[]): Promise<SqlResult>
  release(): void
}
export interface SqlPool { connect(): Promise<SqlClient> }
export const millis = (value: unknown) => value instanceof Date ? value.getTime() : Date.parse(String(value))
export function bookingRecord(row: Row): BookingRecord {
  return {
    id: String(row.id), studentId: String(row.student_id), roundId: String(row.round_id),
    sessionId: String(row.session_id), status: row.status as BookingRecord['status'],
    credentialHash: String(row.credential_hash), credentialCiphertext: row.credential_ciphertext ? String(row.credential_ciphertext) : undefined,
    version: Number(row.version), createdAt: millis(row.created_at), updatedAt: millis(row.updated_at),
  }
}
function sqlError(error: unknown): never {
  const row = error as { code?: string; constraint?: string }
  if (row.code === '23505') {
    if (row.constraint === 'bookings_active_student_round_uq') throw new BusinessError('DUPLICATE_BOOKING', '本轮已有有效预约')
    if (row.constraint === 'students_student_no_key') throw new BusinessError('CONFLICT', '学号重复或已在学生名单中')
    throw new BusinessError('CONFLICT', '记录已存在或身份已关联，请刷新核实')
  }
  if (['23503','23514','22P02','22003','22007','22008'].includes(row.code || ''))
    throw new BusinessError('INVALID_ARGUMENT', '数据无效或关联记录不存在')
  throw error
}
export async function transaction<T>(pool: SqlPool, work: (client: SqlClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect()
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      const result = await work(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      const code = (error as {code?: string}).code
      if (attempt < 2 && (code === '40001' || code === '40P01')) continue
      return sqlError(error)
    } finally { client.release() }
  }
}
export async function read<T>(pool: SqlPool, work: (client: SqlClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try { return await work(client) } finally { client.release() }
}
export async function dbNow(client: SqlClient) {
  return Number((await client.query('SELECT extract(epoch FROM clock_timestamp()) * 1000 AS now')).rows[0].now)
}
export async function lockStudent(client: SqlClient, id: string) {
  const result = await client.query('SELECT id FROM fitness.students WHERE id=$1 FOR UPDATE', [id])
  if (!result.rows.length) throw new BusinessError('NOT_FOUND', '学生不存在')
}
export async function lockSessions(client: SqlClient, ids: string[]) {
  for (const id of [...new Set(ids)].sort())
    await client.query('SELECT id FROM fitness.sessions WHERE id=$1 FOR UPDATE', [id])
}
export function createPgBookingStore(pool: SqlPool, cipher: { seal(value:string):string; open(value:string):string }): BookingStore {
  return { transaction: work => transaction(pool, async client => {
    const tx: BookingTransaction = {
      async lockRequest(accountId, action, requestId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
          [JSON.stringify([accountId,action,requestId])])
      },
      lockStudent: id => lockStudent(client,id),
      lockSessions: ids => lockSessions(client,ids),
      async assertEligible(studentId,sessionId){
        if(!(await client.query('SELECT s.id FROM fitness.sessions s WHERE s.id=$2 AND '+sessionEligibility('$1'),[studentId,sessionId])).rows.length)throw new BusinessError('FORBIDDEN','该场次不面向你的学院或年级开放')
      },
      now: () => dbNow(client),
      async getRequest(key) {
        const [accountId,action,requestId] = JSON.parse(key) as string[]
        const row = (await client.query(
          'SELECT request_hash,response FROM fitness.idempotency_requests WHERE account_id=$1 AND operation=$2 AND request_id=$3',
          [accountId,action,requestId])).rows[0]
        if (!row) return null
        const saved = row.response as { encrypted?: string }
        if (typeof saved.encrypted !== 'string') throw new BusinessError('INTERNAL_ERROR','历史幂等记录需安全迁移')
        return JSON.parse(cipher.open(saved.encrypted)) as IdempotentResult
      },
      async putRequest(key, response) {
        const [accountId,action,requestId] = JSON.parse(key) as string[]
        await client.query(
          "INSERT INTO fitness.idempotency_requests(account_id,operation,request_id,request_hash,response,expires_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '7 days')",
          [accountId,action,requestId,hash(response.fingerprint),JSON.stringify({encrypted:cipher.seal(JSON.stringify(response))})])
      },
      async getSession(id) {
        const row = (await client.query('SELECT * FROM fitness.sessions WHERE id=$1',[id])).rows[0]
        return row ? {id:String(row.id),roundId:String(row.round_id),startAt:millis(row.start_at),endAt:millis(row.end_at),
          bookingDeadline:millis(row.booking_deadline),cancelUntil:millis(row.cancel_until),
          ...(row.booking_open_at?{bookingOpenAt:millis(row.booking_open_at)}:{}),
          capacity:Number(row.capacity),state:row.state as 'open'|'paused'|'closed'} : null
      },
      async getBooking(id, forUpdate = false) {
        const row = (await client.query('SELECT * FROM fitness.bookings WHERE id=$1'+(forUpdate?' FOR UPDATE':''),[id])).rows[0]
        return row ? bookingRecord(row) : null
      },
      async findActive(studentId,roundId) {
        const row = (await client.query("SELECT * FROM fitness.bookings WHERE student_id=$1 AND round_id=$2 AND status IN ('reserved','checked_in')",[studentId,roundId])).rows[0]
        return row ? bookingRecord(row) : null
      },
      async hasApprovedExemption(studentId,roundId) {
        return (await client.query("SELECT 1 FROM fitness.exempt_applications WHERE student_id=$1 AND round_id=$2 AND status='approved'",[studentId,roundId])).rows.length>0
      },
      async countOccupied(id) {
        return Number((await client.query("SELECT count(*) AS n FROM fitness.bookings WHERE session_id=$1 AND status <> 'cancelled'",[id])).rows[0].n)
      },
      async insertBooking(b) {
        await client.query('INSERT INTO fitness.bookings(id,student_id,round_id,session_id,status,credential_hash,credential_ciphertext,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [b.id,b.studentId,b.roundId,b.sessionId,b.status,b.credentialHash,b.credentialCiphertext,new Date(b.createdAt),new Date(b.updatedAt)])
      },
      async updateBooking(b, expectedVersion) {
        const result = await client.query('UPDATE fitness.bookings SET session_id=$2,status=$3,credential_hash=$4,credential_ciphertext=$5,version=version+1,updated_at=$6 WHERE id=$1 AND version=$7',
          [b.id,b.sessionId,b.status,b.credentialHash,b.credentialCiphertext,new Date(b.updatedAt),expectedVersion])
        if (!result.rowCount) throw new BusinessError('VERSION_CONFLICT','预约已变更，请刷新')
      },
      async appendEvent(e) {
        await client.query('INSERT INTO fitness.booking_events(id,booking_id,actor_id,action,from_session_id,to_session_id,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [e.id,e.bookingId,e.actorId,e.action,e.fromSessionId,e.toSessionId,new Date(e.occurredAt)])
        const b=(await client.query('SELECT student_id FROM fitness.bookings WHERE id=$1',[e.bookingId])).rows[0]
        if(b)await emitSystemNotice(client,{actorId:e.actorId,key:'booking-event:'+e.id,kind:'booking',title:({create:'体测预约成功',reschedule:'体测预约已改约',cancel:'体测预约已取消',withdraw:'体测预约状态已更新',absent:'原预约已逾期'})[e.action],body:'您的体测预约状态已更新，请在预约记录中查看最新安排。',destination:{page:'bookings',bookingId:e.bookingId,studentId:String(b.student_id)},recipientSql:studentReceivers,values:[b.student_id]})
      },
    }
    return work(tx)
  }) }
}
