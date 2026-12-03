-- 利用已有学院/班级字段；不新增重复班级目录，不改已有业务数据。
BEGIN;
CREATE INDEX IF NOT EXISTS students_college_class_idx ON fitness.students(college,class_name,student_no);
CREATE INDEX IF NOT EXISTS reports_peer_batch_idx ON fitness.fitness_reports(batch_id,sex_snapshot,college_year_snapshot,student_id) WHERE source='import';
INSERT INTO fitness.schema_migrations(version) VALUES('0013_class_comparison');
COMMIT;
