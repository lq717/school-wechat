BEGIN;
ALTER TABLE fitness.notifications DROP CONSTRAINT notifications_category_check;
ALTER TABLE fitness.notifications ADD CONSTRAINT notifications_category_check CHECK(category IN ('arrangement','policy','feedback'));
CREATE TABLE fitness.feedback (
 id uuid PRIMARY KEY,account_id uuid NOT NULL REFERENCES fitness.accounts(id),student_id uuid NOT NULL REFERENCES fitness.students(id),
 request_id text NOT NULL CHECK(char_length(request_id) BETWEEN 1 AND 128),
 category text NOT NULL CHECK(category IN ('booking','results','identity','other')),
 description text NOT NULL CHECK(char_length(description) BETWEEN 10 AND 2000),context text NOT NULL DEFAULT '' CHECK(char_length(context)<=200),
 student_name text NOT NULL,student_no text NOT NULL,college text NOT NULL,class_name text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','resolved')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),created_day date NOT NULL DEFAULT ((clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date),
 reply text NOT NULL DEFAULT '',replied_at timestamptz,handled_by uuid REFERENCES fitness.accounts(id),version integer NOT NULL DEFAULT 1,
 UNIQUE(student_id,request_id),CHECK((status='resolved')=(replied_at IS NOT NULL))
);
CREATE INDEX feedback_student_day ON fitness.feedback(student_id,created_day,created_at DESC);
CREATE INDEX feedback_queue ON fitness.feedback(status,created_at DESC,id);
ALTER TABLE fitness.feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fitness.feedback FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON fitness.feedback FROM %I',r); END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
  GRANT SELECT,INSERT,UPDATE,DELETE ON fitness.feedback TO fitness_runtime;
  CREATE POLICY backend_runtime ON fitness.feedback TO fitness_runtime USING(true) WITH CHECK(true);
 END IF;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0011_feedback');
COMMIT;
