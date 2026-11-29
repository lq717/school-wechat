BEGIN;
-- 学生名单沿用 students；账号由管理员预录，没有默认密码或预置账号。
CREATE TABLE fitness.password_credentials (
  account_id uuid PRIMARY KEY REFERENCES fitness.accounts(id),
  password_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fitness.account_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  account_id uuid NOT NULL REFERENCES fitness.accounts(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_sessions_account_idx ON fitness.account_sessions(account_id);
CREATE TABLE fitness.wechat_identities (
  app_id text NOT NULL,
  open_id text NOT NULL,
  account_id uuid NOT NULL REFERENCES fitness.accounts(id),
  bound_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app_id, open_id),
  UNIQUE(account_id, app_id)
);
-- 仅后端可解密；预约表仍只通过摘要查验凭证。旧数据需重新签发，不能编造凭证。
ALTER TABLE fitness.bookings ADD COLUMN credential_ciphertext text;
CREATE TABLE fitness.settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fitness.admin_events (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES fitness.accounts(id),
  action text NOT NULL,
  target_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO fitness.schema_migrations(version) VALUES ('0002_real_backend');
COMMIT;
