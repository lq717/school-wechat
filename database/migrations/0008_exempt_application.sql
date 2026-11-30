BEGIN;
-- 免测申请：一次体测（test_rounds）对应一次整次免测申请，不按单项拆分。
-- 审核通过后由后端在同一事务内生成 source='exempt' 的成绩报告（总分 60）。
ALTER TABLE fitness.test_rounds
  ADD COLUMN sequence smallint NOT NULL DEFAULT 1 CHECK (sequence BETWEEN 1 AND 2);
-- 一年两次体测的学校靠 sequence 区分第几次；大一大二只安排 1 次，大三安排 2 次。

ALTER TABLE fitness.fitness_reports
  ADD COLUMN source text NOT NULL DEFAULT 'import' CHECK (source IN ('import', 'exempt'));

-- 成绩批次此前与轮次没有关联，导致「这一轮是否已出成绩」无从判断。
-- 加 round_id 让免测认定批次能精确挂到某一轮体测上，历史批次保持 NULL。
ALTER TABLE fitness.result_batches
  ADD COLUMN round_id uuid REFERENCES fitness.test_rounds(id),
  ADD COLUMN kind text NOT NULL DEFAULT 'import' CHECK (kind IN ('import', 'exempt'));
CREATE INDEX result_batches_round_idx ON fitness.result_batches (round_id);
-- 每个轮次只允许一个免测认定批次，重复审核不会复制出多个批次。
CREATE UNIQUE INDEX result_batches_exempt_round_uq
  ON fitness.result_batches (round_id) WHERE kind = 'exempt';

CREATE TABLE fitness.exempt_applications (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES fitness.students(id),
  round_id uuid NOT NULL REFERENCES fitness.test_rounds(id),
  academic_year_start smallint NOT NULL CHECK (academic_year_start BETWEEN 2000 AND 9998),
  reason_code text NOT NULL CHECK (reason_code IN ('injury', 'disability', 'physiological', 'other')),
  reason_text text NOT NULL CHECK (char_length(btrim(reason_text)) BETWEEN 2 AND 500),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  reviewer_id uuid REFERENCES fitness.accounts(id),
  reviewed_at timestamptz,
  review_reason text CHECK (review_reason IS NULL
    OR char_length(btrim(review_reason)) BETWEEN 1 AND 500),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- 审核结论必须成对出现：有审核人就有时间，反之亦然。
  CHECK ((reviewer_id IS NULL) = (reviewed_at IS NULL)),
  CHECK (status NOT IN ('pending', 'withdrawn') OR reviewer_id IS NULL),
  -- 通过和驳回都必须填写理由，学生端据此展示。
  CHECK (status NOT IN ('approved', 'rejected') OR review_reason IS NOT NULL)
);
-- 同一学生同一轮次只允许一条在审或已通过的申请；驳回后可重新提交。
CREATE UNIQUE INDEX exempt_applications_active_uq
  ON fitness.exempt_applications (student_id, round_id)
  WHERE status IN ('pending', 'approved');
CREATE INDEX exempt_applications_status_idx ON fitness.exempt_applications (status, created_at DESC, id);
CREATE INDEX exempt_applications_round_idx ON fitness.exempt_applications (round_id, status);
CREATE INDEX exempt_applications_student_idx ON fitness.exempt_applications (student_id, created_at DESC, id);

CREATE TABLE fitness.exempt_attachments (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES fitness.exempt_applications(id) ON DELETE CASCADE,
  file_id text NOT NULL CHECK (btrim(file_id) <> '' AND char_length(file_id) <= 512),
  file_name text NOT NULL CHECK (char_length(btrim(file_name)) BETWEEN 1 AND 200),
  mime text NOT NULL CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  kind text NOT NULL CHECK (kind IN ('pdf', 'image')),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id, file_id)
);
CREATE INDEX exempt_attachments_application_idx ON fitness.exempt_attachments (application_id, uploaded_at);

CREATE TABLE fitness.exempt_events (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES fitness.exempt_applications(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES fitness.accounts(id),
  action text NOT NULL CHECK (action IN ('submit', 'withdraw', 'approve', 'reject')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exempt_events_application_idx ON fitness.exempt_events (application_id, occurred_at, id);

REVOKE ALL ON fitness.exempt_applications FROM PUBLIC;
REVOKE ALL ON fitness.exempt_attachments FROM PUBLIC;
REVOKE ALL ON fitness.exempt_events FROM PUBLIC;
ALTER TABLE fitness.exempt_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitness.exempt_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitness.exempt_events ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
    GRANT SELECT,INSERT,UPDATE ON fitness.exempt_applications TO fitness_runtime;
    GRANT SELECT,INSERT,DELETE ON fitness.exempt_attachments TO fitness_runtime;
    GRANT SELECT,INSERT ON fitness.exempt_events TO fitness_runtime;
    CREATE POLICY backend_runtime ON fitness.exempt_applications TO fitness_runtime USING (true) WITH CHECK (true);
    CREATE POLICY backend_runtime ON fitness.exempt_attachments TO fitness_runtime USING (true) WITH CHECK (true);
    CREATE POLICY backend_runtime ON fitness.exempt_events TO fitness_runtime USING (true) WITH CHECK (true);
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON fitness.exempt_applications FROM anon;
    REVOKE ALL ON fitness.exempt_attachments FROM anon;
    REVOKE ALL ON fitness.exempt_events FROM anon;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON fitness.exempt_applications FROM authenticated;
    REVOKE ALL ON fitness.exempt_attachments FROM authenticated;
    REVOKE ALL ON fitness.exempt_events FROM authenticated;
  END IF;
END $$;

INSERT INTO fitness.schema_migrations(version) VALUES('0008_exempt_application');
COMMIT;
