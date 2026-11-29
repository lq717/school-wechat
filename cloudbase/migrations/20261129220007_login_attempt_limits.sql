BEGIN;
-- Counts password failures plus in-flight checks. Never stores passwords/tokens.
-- One row per school account; the first attempt after Shanghai midnight resets it.
CREATE TABLE fitness.login_attempt_limits (
  account_id uuid PRIMARY KEY REFERENCES fitness.accounts(id) ON DELETE CASCADE,
  attempt_day date NOT NULL,
  attempts smallint NOT NULL CHECK (attempts BETWEEN 0 AND 3)
);
CREATE INDEX accounts_login_subject_idx ON fitness.accounts(provider_scope,lower(subject)) WHERE provider='cloudbase';
REVOKE ALL ON fitness.login_attempt_limits FROM PUBLIC;
ALTER TABLE fitness.login_attempt_limits ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
    GRANT SELECT,INSERT,UPDATE ON fitness.login_attempt_limits TO fitness_runtime;
    CREATE POLICY backend_runtime ON fitness.login_attempt_limits TO fitness_runtime USING (true) WITH CHECK (true);
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON fitness.login_attempt_limits FROM anon;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON fitness.login_attempt_limits FROM authenticated;
  END IF;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0007_login_attempt_limits');
UPDATE fitness.schema_migrations SET checksum='b7b4eb31ad982dba5802ceef33cb28e5565aa3fc065d40bbb70c54017c51496e' WHERE version='0007_login_attempt_limits';
COMMIT;
