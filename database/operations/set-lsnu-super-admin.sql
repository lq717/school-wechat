-- 用户已明确授权：仅将 lsnu_admin 设为超管，并转移其开发者微信测试关联。
-- 固定目标、业务约束和审计均在一个原子 DO 语句内；不输出 OpenID。
DO $$
DECLARE owner_id uuid; student_id uuid; owner_bindings integer; source_bindings integer; changed integer;
BEGIN
  SELECT id INTO STRICT owner_id FROM fitness.accounts
    WHERE provider_scope='LSNU' AND subject='lsnu_admin'
      AND id='903411e4-b52c-41b7-ab90-69dc2ca5187d'
      AND cloudbase_uid='903411e4-b52c-41b7-ab90-69dc2ca5187d' AND NOT disabled FOR UPDATE;
  SELECT id INTO STRICT student_id FROM fitness.accounts
    WHERE provider_scope='LSNU' AND subject='lsnu_demo01'
      AND id='a7de95bf-b824-4568-9617-402a63b0db05' FOR UPDATE;
  IF NOT EXISTS(SELECT 1 FROM fitness.admin_roles WHERE account_id=owner_id AND role='administrator') THEN
    RAISE EXCEPTION 'Owner must already be an administrator';
  END IF;
  IF EXISTS(SELECT 1 FROM fitness.admin_roles WHERE role='super_administrator' AND account_id<>owner_id) THEN
    RAISE EXCEPTION 'Another super administrator already exists';
  END IF;
  LOCK TABLE fitness.wechat_identities IN SHARE ROW EXCLUSIVE MODE;
  SELECT count(*) INTO owner_bindings FROM fitness.wechat_identities WHERE account_id=owner_id AND app_id='wx10df80d6d2eb526a';
  SELECT count(*) INTO source_bindings FROM fitness.wechat_identities WHERE account_id=student_id AND app_id='wx10df80d6d2eb526a';
  IF NOT ((owner_bindings=0 AND source_bindings=1) OR (owner_bindings=1 AND source_bindings=0)) THEN
    RAISE EXCEPTION 'Unexpected WeChat binding state';
  END IF;
  INSERT INTO fitness.admin_roles(account_id,role,granted_by)
    VALUES(owner_id,'super_administrator',owner_id) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed=1 THEN
    INSERT INTO fitness.admin_events(id,actor_id,action,target_id)
      VALUES(gen_random_uuid(),owner_id,'grant_super_administrator',owner_id);
  END IF;
  IF owner_bindings=0 THEN
    UPDATE fitness.wechat_identities SET account_id=owner_id,bound_at=clock_timestamp()
      WHERE account_id=student_id AND app_id='wx10df80d6d2eb526a';
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed<>1 THEN RAISE EXCEPTION 'Expected exactly one developer binding'; END IF;
    INSERT INTO fitness.admin_events(id,actor_id,action,target_id) VALUES
      (gen_random_uuid(),owner_id,'release_test_student_wechat',student_id),
      (gen_random_uuid(),owner_id,'bind_super_administrator_wechat',owner_id);
  END IF;
END $$;
