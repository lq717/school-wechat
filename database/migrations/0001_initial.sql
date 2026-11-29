-- 初始结构。仅在空数据库执行一次；失败时整批回滚。
-- 不依赖扩展；ID 由后端生成 UUID，禁止将前端 Mock ID 原样用于生产。
BEGIN;
CREATE SCHEMA fitness;

CREATE TABLE fitness.schema_migrations (
    version text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
);

-- 账号只保存外部身份映射，不存明文密码，也不直接信任客户端传入的身份。
CREATE TABLE fitness.accounts (
    id uuid PRIMARY KEY,
    provider text NOT NULL CHECK (btrim(provider) <> ''),
    provider_scope text NOT NULL CHECK (btrim(provider_scope) <> ''),
    subject text NOT NULL CHECK (btrim(subject) <> ''),
    disabled boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_scope, subject)
);

CREATE TABLE fitness.students (
    id uuid PRIMARY KEY,
    student_no text NOT NULL UNIQUE CHECK (btrim(student_no) <> ''),
    name text NOT NULL CHECK (btrim(name) <> ''),
    college text NOT NULL CHECK (btrim(college) <> ''),
    class_name text NOT NULL CHECK (btrim(class_name) <> ''),
    sex text CHECK (sex IN ('male', 'female')),
    college_year smallint CHECK (college_year BETWEEN 1 AND 4),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX students_college_idx ON fitness.students (college, student_no);

-- 当前按单账号绑定单学生设计；解绑保留历史，再次绑定须重新核验。
CREATE TABLE fitness.student_bindings (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES fitness.accounts(id),
    student_id uuid NOT NULL REFERENCES fitness.students(id),
    verified_by uuid REFERENCES fitness.accounts(id),
    verification_method text NOT NULL CHECK (btrim(verification_method) <> ''),
    bound_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    CHECK (revoked_at IS NULL OR revoked_at >= bound_at)
);
CREATE UNIQUE INDEX bindings_active_account_uq ON fitness.student_bindings (account_id)
    WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX bindings_active_student_uq ON fitness.student_bindings (student_id)
    WHERE revoked_at IS NULL;

CREATE TABLE fitness.admin_roles (
    account_id uuid NOT NULL REFERENCES fitness.accounts(id),
    role text NOT NULL CHECK (role IN ('administrator', 'checkin_staff')),
    granted_by uuid REFERENCES fitness.accounts(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, role)
);

-- 轮次用于限制同一学生同轮次仅一个有效预约；成绩批次是另一个概念。
CREATE TABLE fitness.test_rounds (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> ''),
    academic_year_start smallint NOT NULL CHECK (academic_year_start BETWEEN 2000 AND 9998),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fitness.sessions (
    id uuid PRIMARY KEY,
    round_id uuid NOT NULL REFERENCES fitness.test_rounds(id),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 50),
    location text NOT NULL CHECK (char_length(btrim(location)) BETWEEN 1 AND 80),
    start_at timestamptz NOT NULL,
    end_at timestamptz NOT NULL,
    booking_deadline timestamptz NOT NULL,
    cancel_until timestamptz NOT NULL,
    capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 1000),
    state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'paused', 'closed')),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, round_id),
    CHECK (start_at < end_at),
    CHECK (booking_deadline <= start_at),
    CHECK (cancel_until <= start_at)
);
CREATE INDEX sessions_start_idx ON fitness.sessions (start_at, id);
CREATE INDEX sessions_round_idx ON fitness.sessions (round_id, start_at);

CREATE TABLE fitness.bookings (
    id uuid PRIMARY KEY,
    student_id uuid NOT NULL REFERENCES fitness.students(id),
    round_id uuid NOT NULL REFERENCES fitness.test_rounds(id),
    session_id uuid NOT NULL,
    status text NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved', 'checked_in', 'cancelled', 'absent', 'withdrawn')),
    -- 保存后端生成的高熵凭证摘要；原始凭证签发和轮换由后端处理。
    credential_hash text NOT NULL UNIQUE CHECK (credential_hash ~ '^[0-9a-f]{64}$'),
    checked_in_at timestamptz,
    checked_in_by uuid REFERENCES fitness.accounts(id),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (session_id, round_id) REFERENCES fitness.sessions(id, round_id),
    CHECK ((status = 'checked_in') = (checked_in_at IS NOT NULL)),
    CHECK ((checked_in_at IS NULL) = (checked_in_by IS NULL))
);
CREATE UNIQUE INDEX bookings_active_student_round_uq
    ON fitness.bookings (student_id, round_id)
    WHERE status IN ('reserved', 'checked_in');
CREATE INDEX bookings_session_status_idx ON fitness.bookings (session_id, status, id);
CREATE INDEX bookings_student_idx ON fitness.bookings (student_id, created_at DESC, id);
CREATE INDEX bookings_round_idx ON fitness.bookings (round_id);

CREATE TABLE fitness.booking_events (
    id uuid PRIMARY KEY,
    booking_id uuid NOT NULL REFERENCES fitness.bookings(id),
    actor_id uuid NOT NULL REFERENCES fitness.accounts(id),
    action text NOT NULL CHECK (action IN ('create', 'cancel', 'reschedule', 'checkin', 'absent', 'withdraw')),
    from_session_id uuid REFERENCES fitness.sessions(id),
    to_session_id uuid NOT NULL REFERENCES fitness.sessions(id),
    occurred_at timestamptz NOT NULL DEFAULT now(),
    details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object')
);
CREATE INDEX booking_events_booking_idx ON fitness.booking_events (booking_id, occurred_at, id);

CREATE TABLE fitness.result_batches (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> ''),
    academic_year_start smallint NOT NULL CHECK (academic_year_start BETWEEN 2000 AND 9998),
    test_date date NOT NULL,
    published boolean NOT NULL DEFAULT false,
    published_at timestamptz,
    published_by uuid REFERENCES fitness.accounts(id),
    created_by uuid NOT NULL REFERENCES fitness.accounts(id),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (published = (published_at IS NOT NULL)),
    CHECK ((published_at IS NULL) = (published_by IS NULL))
);
CREATE INDEX result_batches_year_idx ON fitness.result_batches (academic_year_start, test_date DESC, id);

CREATE TABLE fitness.fitness_reports (
    id uuid PRIMARY KEY,
    batch_id uuid NOT NULL REFERENCES fitness.result_batches(id),
    student_id uuid NOT NULL REFERENCES fitness.students(id),
    student_no_snapshot text NOT NULL CHECK (btrim(student_no_snapshot) <> ''),
    name_snapshot text NOT NULL CHECK (btrim(name_snapshot) <> ''),
    sex_snapshot text CHECK (sex_snapshot IN ('male', 'female')),
    college_year_snapshot smallint CHECK (college_year_snapshot BETWEEN 1 AND 4),
    scoring_version text NOT NULL CHECK (btrim(scoring_version) <> ''),
    standard_score numeric(5,1) CHECK (standard_score BETWEEN 0 AND 100),
    bonus_score numeric(4,1) CHECK (bonus_score BETWEEN 0 AND 20),
    total_score numeric(5,1) CHECK (total_score BETWEEN 0 AND 120),
    grade text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (batch_id, student_id),
    CHECK (total_score IS NULL OR (
        standard_score IS NOT NULL AND bonus_score IS NOT NULL
        AND sex_snapshot IS NOT NULL AND college_year_snapshot IS NOT NULL
        AND total_score = standard_score + bonus_score
    ))
);
CREATE INDEX fitness_reports_student_idx ON fitness.fitness_reports (student_id, batch_id);

CREATE TABLE fitness.report_items (
    report_id uuid NOT NULL REFERENCES fitness.fitness_reports(id),
    item_code text NOT NULL,
    unit text NOT NULL,
    measured_value numeric(12,3),
    status text NOT NULL CHECK (status IN ('measured', 'missing', 'exempt', 'pending')),
    score numeric(5,1) CHECK (score BETWEEN 0 AND 100),
    PRIMARY KEY (report_id, item_code),
    CHECK (
        (item_code IN ('height', 'reach', 'jump') AND unit = 'cm') OR
        (item_code = 'weight' AND unit = 'kg') OR
        (item_code = 'vital' AND unit = 'mL') OR
        (item_code IN ('sprint', 'run800', 'run1000') AND unit = 's') OR
        (item_code IN ('situp', 'pullup') AND unit = 'count')
    ),
    CHECK ((status = 'measured') = (measured_value IS NOT NULL)),
    CHECK (status = 'measured' OR score IS NULL),
    CHECK (item_code = 'reach' OR measured_value >= 0),
    CHECK (item_code NOT IN ('height', 'weight', 'sprint', 'run800', 'run1000') OR measured_value > 0),
    CHECK (item_code NOT IN ('situp', 'pullup', 'vital') OR measured_value = trunc(measured_value)),
    CHECK (item_code NOT IN ('height', 'weight') OR score IS NULL)
);

CREATE TABLE fitness.import_jobs (
    id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('students', 'results')),
    created_by uuid NOT NULL REFERENCES fitness.accounts(id),
    file_name text NOT NULL CHECK (btrim(file_name) <> ''),
    file_hash text NOT NULL CHECK (file_hash ~ '^[0-9a-f]{64}$'),
    state text NOT NULL DEFAULT 'preview' CHECK (state IN ('preview', 'committed', 'failed', 'expired')),
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
    valid_count integer NOT NULL DEFAULT 0 CHECK (valid_count >= 0),
    invalid_count integer NOT NULL DEFAULT 0 CHECK (invalid_count >= 0),
    result_batch_id uuid REFERENCES fitness.result_batches(id),
    expires_at timestamptz NOT NULL,
    committed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (state <> 'committed' OR invalid_count = 0),
    CHECK ((state = 'committed') = (committed_at IS NOT NULL)),
    CHECK (kind <> 'students' OR result_batch_id IS NULL),
    CHECK (kind <> 'results' OR state <> 'committed' OR result_batch_id IS NOT NULL),
    CHECK (expires_at > created_at)
);
CREATE INDEX import_jobs_creator_idx ON fitness.import_jobs (created_by, created_at DESC);

CREATE TABLE fitness.import_rows (
    job_id uuid NOT NULL REFERENCES fitness.import_jobs(id),
    line_number integer NOT NULL CHECK (line_number >= 2),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    errors jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(errors) = 'array'),
    PRIMARY KEY (job_id, line_number)
);

-- 同一身份、操作、请求号唯一。与业务写入同事务保存，禁止提交未完成占位。
CREATE TABLE fitness.idempotency_requests (
    account_id uuid NOT NULL REFERENCES fitness.accounts(id),
    operation text NOT NULL CHECK (btrim(operation) <> ''),
    request_id text NOT NULL CHECK (btrim(request_id) <> ''),
    request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    response jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (account_id, operation, request_id),
    CHECK (expires_at > created_at)
);
CREATE INDEX idempotency_expiry_idx ON fitness.idempotency_requests (expires_at);

-- 当前仅预约和累计签到；余量不能直接当作插入许可，写入仍须锁场次并复核。
CREATE VIEW fitness.session_attendance AS
SELECT s.id AS session_id,
       count(b.id) FILTER (WHERE b.status <> 'cancelled') AS occupied_count,
       count(b.id) FILTER (WHERE b.status = 'checked_in') AS checked_in_count,
       s.capacity - count(b.id) FILTER (WHERE b.status <> 'cancelled') AS remaining
FROM fitness.sessions s
LEFT JOIN fitness.bookings b ON b.session_id = s.id
GROUP BY s.id, s.capacity;

INSERT INTO fitness.schema_migrations (version) VALUES ('0001_initial');
COMMIT;
