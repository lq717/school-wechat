-- 只在独立测试数据库运行。任何失败由 psql ON_ERROR_STOP 阻止继续；断开连接回滚。
-- 所有数据位于事务内，不保留测试账号、学生或成绩。
BEGIN;
DO $test$
<<fixture>>
DECLARE
    account_id uuid := '10000000-0000-0000-0000-000000000001';
    student_id uuid := '20000000-0000-0000-0000-000000000001';
    round_id uuid := '30000000-0000-0000-0000-000000000001';
    other_round_id uuid := '30000000-0000-0000-0000-000000000002';
    session_id uuid := '40000000-0000-0000-0000-000000000001';
    batch_id uuid := '50000000-0000-0000-0000-000000000001';
    report_id uuid := '60000000-0000-0000-0000-000000000001';
BEGIN
    INSERT INTO fitness.accounts (id, provider, provider_scope, subject)
    VALUES (account_id, 'test', 'constraints', 'test-only');
    INSERT INTO fitness.students (id, student_no, name, college, class_name)
    VALUES (student_id, '000001-constraint-test', '测试学生', '测试学院', '测试班');
    INSERT INTO fitness.test_rounds (id, name, academic_year_start)
    VALUES (round_id, '测试轮次', 2026), (other_round_id, '另一轮次', 2026);
    INSERT INTO fitness.sessions (
        id, round_id, title, location, start_at, end_at, booking_deadline, cancel_until, capacity
    ) VALUES (
        session_id, round_id, '测试场次', '测试地点',
        '2026-11-25T09:00:00+08:00', '2026-11-25T10:00:00+08:00',
        '2026-11-25T08:00:00+08:00', '2026-11-25T08:00:00+08:00', 20
    );
    INSERT INTO fitness.bookings (id, student_id, round_id, session_id, credential_hash)
    VALUES ('70000000-0000-0000-0000-000000000001', student_id, round_id, session_id, repeat('a', 64));

    BEGIN
        INSERT INTO fitness.bookings (id, student_id, round_id, session_id, credential_hash)
        VALUES ('70000000-0000-0000-0000-000000000002', student_id, round_id, session_id, repeat('b', 64));
        RAISE EXCEPTION 'FAIL: 同轮次有效预约未阻止重复';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO fitness.bookings (id, student_id, round_id, session_id, credential_hash)
        VALUES ('70000000-0000-0000-0000-000000000003', student_id, other_round_id, session_id, repeat('c', 64));
        RAISE EXCEPTION 'FAIL: 场次与轮次不一致未被拒绝';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        UPDATE fitness.bookings SET status = 'checked_in'
        WHERE id = '70000000-0000-0000-0000-000000000001';
        RAISE EXCEPTION 'FAIL: 缺少签到时间与操作人未被拒绝';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    INSERT INTO fitness.result_batches (id, name, academic_year_start, test_date, created_by)
    VALUES (batch_id, '测试批次', 2026, '2026-11-25', account_id);
    INSERT INTO fitness.fitness_reports (
        id, batch_id, student_id, student_no_snapshot, name_snapshot, scoring_version
    ) VALUES (report_id, batch_id, student_id, '000001-constraint-test', '测试学生', 'test-only');

    -- 体前屈零值、负值及待核分必须能够写入；缺测不能补零。
    INSERT INTO fitness.report_items (report_id, item_code, unit, measured_value, status)
    VALUES (report_id, 'reach', 'cm', 0, 'measured'),
           (report_id, 'vital', 'mL', NULL, 'missing'),
           (report_id, 'pullup', 'count', 0, 'measured');
    UPDATE fitness.report_items SET measured_value = -5
    WHERE item_code = 'reach' AND report_items.report_id = fixture.report_id;
    BEGIN
        INSERT INTO fitness.report_items (report_id, item_code, unit, measured_value, status)
        VALUES (report_id, 'jump', 'cm', 0, 'missing');
        RAISE EXCEPTION 'FAIL: 缺测值零未被拒绝';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO fitness.report_items (report_id, item_code, unit, measured_value, status)
        VALUES (report_id, 'sprint', 'cm', 8, 'measured');
        RAISE EXCEPTION 'FAIL: 跑步单位错误未被拒绝';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE fitness.fitness_reports SET total_score = 80 WHERE id = report_id;
        RAISE EXCEPTION 'FAIL: 不完整的评分快照未被拒绝';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE fitness.result_batches SET published = true WHERE id = batch_id;
        RAISE EXCEPTION 'FAIL: 缺少发布元数据未被拒绝';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- 取消后可重新预约；未到场保留占用但不再属于有效预约。
    UPDATE fitness.bookings SET status = 'cancelled'
    WHERE id = '70000000-0000-0000-0000-000000000001';
    INSERT INTO fitness.bookings (id, student_id, round_id, session_id, credential_hash, status)
    VALUES ('70000000-0000-0000-0000-000000000004', student_id, round_id, session_id, repeat('d', 64), 'absent');
    IF (SELECT occupied_count FROM fitness.session_attendance WHERE session_attendance.session_id = fixture.session_id) <> 1 THEN
        RAISE EXCEPTION 'FAIL: 未到场占用或取消释放统计错误';
    END IF;
    RAISE NOTICE 'PASS: 约束检查通过；测试数据即将回滚';
END
$test$;
ROLLBACK;
