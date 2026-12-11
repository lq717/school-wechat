BEGIN;

ALTER TABLE fitness.bookings
    ADD COLUMN backfill_at timestamptz,
    ADD COLUMN cancel_reason text CHECK (cancel_reason IN ('student', 'timeout')),
    ADD CHECK (cancel_reason IS NULL OR status = 'cancelled');

-- 历史自主取消与预约更新共用同一个时间戳，核对当时的学生身份及事件。
UPDATE fitness.bookings b SET cancel_reason = 'student'
WHERE b.status = 'cancelled' AND EXISTS (
    SELECT 1 FROM fitness.booking_events e
    JOIN fitness.student_bindings sb ON sb.account_id = e.actor_id AND sb.student_id = b.student_id
    WHERE e.booking_id = b.id AND e.action = 'cancel' AND e.occurred_at = b.updated_at
      AND e.details = '{}'::jsonb AND sb.bound_at <= e.occurred_at
      AND (sb.revoked_at IS NULL OR sb.revoked_at > e.occurred_at)
);
CREATE INDEX bookings_self_cancel_idx ON fitness.bookings (student_id, round_id)
    WHERE cancel_reason = 'student';

ALTER TABLE fitness.booking_events ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE fitness.booking_events DROP CONSTRAINT booking_events_action_check;
ALTER TABLE fitness.booking_events
    ADD CONSTRAINT booking_events_action_check
        CHECK (action IN ('create', 'cancel', 'reschedule', 'checkin', 'absent', 'withdraw', 'timeout')),
    ADD CHECK ((actor_id IS NULL) = (action = 'timeout'));

-- 读取时按数据库时间生效，后台处理延迟不影响签到期限和可用名额。
CREATE VIEW fitness.booking_lifecycle AS
SELECT b.*, deadline.checkin_deadline,
       CASE WHEN expiry.timed_out THEN 'cancelled' ELSE b.status END AS effective_status,
       CASE WHEN expiry.timed_out THEN 'timeout' ELSE b.cancel_reason END AS effective_cancel_reason
FROM fitness.bookings b
JOIN fitness.sessions s ON s.id = b.session_id
CROSS JOIN LATERAL (
    SELECT least(s.end_at, greatest(s.start_at, b.backfill_at) + interval '15 minutes') AS checkin_deadline
) deadline
CROSS JOIN LATERAL (
    SELECT b.status = 'reserved' AND deadline.checkin_deadline <= statement_timestamp() AS timed_out
) expiry;

CREATE OR REPLACE VIEW fitness.session_attendance AS
SELECT s.id AS session_id,
       count(b.id) FILTER (WHERE b.effective_status <> 'cancelled') AS occupied_count,
       count(b.id) FILTER (WHERE b.effective_status = 'checked_in') AS checked_in_count,
       s.capacity - count(b.id) FILTER (WHERE b.effective_status <> 'cancelled') AS remaining,
       -- 常规截止后，只开放截止后腾出的名额。补位取消会归还同一个名额。
       greatest(0, least(
           s.capacity - count(b.id) FILTER (WHERE b.effective_status <> 'cancelled'),
           count(b.id) FILTER (WHERE b.backfill_at IS NULL AND b.effective_status = 'cancelled'
               AND (b.effective_cancel_reason = 'timeout' OR b.updated_at >= s.booking_deadline))
           - count(b.id) FILTER (WHERE b.backfill_at IS NOT NULL AND b.effective_status <> 'cancelled')
       )) AS backfill_remaining
FROM fitness.sessions s
LEFT JOIN fitness.booking_lifecycle b ON b.session_id = s.id
GROUP BY s.id, s.capacity;

REVOKE ALL ON fitness.booking_lifecycle FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
            EXECUTE format('REVOKE ALL ON fitness.booking_lifecycle FROM %I', role_name);
        END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fitness_runtime') THEN
        GRANT SELECT ON fitness.booking_lifecycle TO fitness_runtime;
    END IF;
END $$;

INSERT INTO fitness.schema_migrations(version) VALUES ('0020_booking_cancellation');
COMMIT;
