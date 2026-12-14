BEGIN;
CREATE TABLE fitness.notifications (
 id uuid PRIMARY KEY,title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 100),body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 10000),
 category text NOT NULL CHECK(category IN ('arrangement','policy')),audience text NOT NULL CHECK(audience IN ('students','college_admin')),
 college_ids uuid[] NOT NULL DEFAULT '{}',status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published')),
 version integer NOT NULL DEFAULT 1,created_by uuid NOT NULL REFERENCES fitness.accounts(id),created_at timestamptz NOT NULL DEFAULT now(),published_at timestamptz,
 CHECK((status='published')=(published_at IS NOT NULL))
);
CREATE TABLE fitness.notification_receipts (
 notice_id uuid NOT NULL REFERENCES fitness.notifications(id),account_id uuid NOT NULL REFERENCES fitness.accounts(id),
 delivered_at timestamptz NOT NULL DEFAULT now(),read_at timestamptz,PRIMARY KEY(notice_id,account_id)
);
CREATE INDEX notice_inbox_idx ON fitness.notification_receipts(account_id,delivered_at DESC);
ALTER TABLE fitness.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE fitness.notification_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fitness.notifications,fitness.notification_receipts FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON fitness.notifications,fitness.notification_receipts FROM %I',r); END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fitness_runtime') THEN
  GRANT SELECT,INSERT,UPDATE,DELETE ON fitness.notifications,fitness.notification_receipts TO fitness_runtime;
  CREATE POLICY backend_runtime ON fitness.notifications TO fitness_runtime USING(true) WITH CHECK(true);
  CREATE POLICY backend_runtime ON fitness.notification_receipts TO fitness_runtime USING(true) WITH CHECK(true);
 END IF;
END $$;
INSERT INTO fitness.schema_migrations(version) VALUES('0010_notifications');
COMMIT;
