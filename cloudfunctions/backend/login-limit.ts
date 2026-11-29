import { BusinessError } from '../core/errors'
import { read, type SqlPool } from './sql'

// Each school account has one row. Reserve before calling Auth, release the
// connection during the network request, refund only a confirmed non-failure.
export function createLoginLimit(pool: SqlPool, scope: string) {
  return {
    async reserve(username: string) {
      return read(pool, async c => {
        const account = (await c.query(
          "SELECT id,subject FROM fitness.accounts WHERE provider_scope=$1 AND provider='cloudbase' AND lower(subject)=lower($2) ORDER BY (subject=$2) DESC,id LIMIT 1",
          [scope, username],
        )).rows[0]
        // Unlisted identities keep the existing provider/roster denial path;
        // never allocate persistent rows for attacker-supplied usernames.
        if (!account) return null
        const row = (await c.query(`
          INSERT INTO fitness.login_attempt_limits(account_id,attempt_day,attempts)
          VALUES($1,(clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date,1)
          ON CONFLICT(account_id) DO UPDATE SET
            attempt_day=EXCLUDED.attempt_day,
            attempts=CASE WHEN login_attempt_limits.attempt_day=EXCLUDED.attempt_day
              THEN login_attempt_limits.attempts+1 ELSE 1 END
          WHERE login_attempt_limits.attempt_day<>EXCLUDED.attempt_day OR login_attempt_limits.attempts<3
          RETURNING attempt_day::text AS day`, [account.id])).rows[0]
        if (!row) throw new BusinessError('ACCOUNT_LOCKED', '今日密码尝试次数已用完，请于北京时间明日零点后重试')
        return { accountId: String(account.id), username: String(account.subject), day: String(row.day) }
      })
    },
    async refund(reservation: { accountId: string; day: string } | null) {
      if (!reservation) return
      await read(pool, c => c.query(
        'UPDATE fitness.login_attempt_limits SET attempts=attempts-1 WHERE account_id=$1 AND attempt_day=$2::date AND attempts>0',
        [reservation.accountId, reservation.day],
      ))
    },
  }
}
