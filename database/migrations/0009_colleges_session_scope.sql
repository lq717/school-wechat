BEGIN;
CREATE TABLE fitness.colleges (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 1 AND 60 AND name=btrim(name)),
  version integer NOT NULL DEFAULT 1 CHECK(version>0)
);
-- UUID 来自 PostgreSQL 内置函数，不依赖扩展。
INSERT INTO fitness.colleges(id,name)
SELECT gen_random_uuid(),name FROM (SELECT college AS name FROM fitness.students UNION SELECT college FROM fitness.college_access) names;
ALTER TABLE fitness.sessions ADD COLUMN college_years smallint[] NOT NULL DEFAULT '{}'
  CHECK(college_years <@ ARRAY[1,2,3,4]::smallint[]);
ALTER TABLE fitness.sessions ADD COLUMN booking_open_at timestamptz;
ALTER TABLE fitness.sessions ADD CONSTRAINT sessions_booking_window CHECK(booking_open_at IS NULL OR booking_open_at<booking_deadline);
CREATE TABLE fitness.session_colleges (
  session_id uuid NOT NULL REFERENCES fitness.sessions(id),
  college_id uuid NOT NULL REFERENCES fitness.colleges(id),
  PRIMARY KEY(session_id,college_id)
);
CREATE INDEX session_colleges_college_idx ON fitness.session_colleges(college_id,session_id);
-- 名单导入/批量调整仍沿用学院文本，登记到同一目录，避免两套学院选项。
CREATE FUNCTION fitness.register_student_college() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO fitness.colleges(id,name) VALUES(gen_random_uuid(),NEW.college) ON CONFLICT(name) DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER register_student_college BEFORE INSERT OR UPDATE OF college ON fitness.students
FOR EACH ROW EXECUTE FUNCTION fitness.register_student_college();
ALTER TABLE fitness.colleges ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitness.session_colleges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fitness.colleges,fitness.session_colleges FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON fitness.colleges,fitness.session_colleges FROM %I',r);
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
    GRANT SELECT,INSERT,UPDATE,DELETE ON fitness.colleges,fitness.session_colleges TO fitness_runtime;
    CREATE POLICY backend_runtime ON fitness.colleges TO fitness_runtime USING(true) WITH CHECK(true);
    CREATE POLICY backend_runtime ON fitness.session_colleges TO fitness_runtime USING(true) WITH CHECK(true);
  END IF;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0009_colleges_session_scope');
COMMIT;
