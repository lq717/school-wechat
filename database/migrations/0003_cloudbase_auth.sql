BEGIN;
ALTER TABLE fitness.accounts ADD COLUMN cloudbase_uid text CHECK (
  cloudbase_uid IS NULL OR char_length(btrim(cloudbase_uid)) BETWEEN 1 AND 64
);
CREATE UNIQUE INDEX accounts_cloudbase_uid_uq ON fitness.accounts(provider_scope,cloudbase_uid)
  WHERE cloudbase_uid IS NOT NULL;
-- 保留业务主键、名单关联和审计；旧身份须由管理员核对后关联平台 UID。
UPDATE fitness.accounts SET disabled=true WHERE provider='password';
UPDATE fitness.account_sessions SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
COMMENT ON TABLE fitness.password_credentials IS 'Legacy only: CloudBase Auth migration stops all reads and writes; retain for reviewed archival.';
COMMENT ON TABLE fitness.account_sessions IS 'Legacy only: no longer accepted by application authentication.';
INSERT INTO fitness.schema_migrations(version) VALUES ('0003_cloudbase_auth');
COMMIT;
