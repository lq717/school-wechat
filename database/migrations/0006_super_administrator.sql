BEGIN;
-- 独立超管标识；保留 administrator 作为业务权限，兼容既有五个函数。
ALTER TABLE fitness.admin_roles DROP CONSTRAINT admin_roles_role_check;
ALTER TABLE fitness.admin_roles ADD CONSTRAINT admin_roles_role_check
  CHECK (role IN ('administrator', 'checkin_staff', 'super_administrator'));
-- 当前项目只设置一个超级管理员；普通账号预录接口不能授予此角色。
CREATE UNIQUE INDEX one_super_administrator ON fitness.admin_roles(role)
  WHERE role='super_administrator';
INSERT INTO fitness.schema_migrations(version) VALUES('0006_super_administrator');
COMMIT;
