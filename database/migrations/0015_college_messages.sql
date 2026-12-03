BEGIN;
ALTER TABLE fitness.students ADD COLUMN major text NOT NULL DEFAULT '' CHECK(char_length(major)<=100);
CREATE INDEX student_college_major_class_idx ON fitness.students(college,major,class_name);
ALTER TABLE fitness.notifications ADD COLUMN origin_college text;
ALTER TABLE fitness.notifications ADD COLUMN target_filter jsonb NOT NULL DEFAULT '{}';
CREATE INDEX notification_origin_college_idx ON fitness.notifications(origin_college,created_at DESC);
INSERT INTO fitness.schema_migrations(version) VALUES('0015_college_messages');
COMMIT;
