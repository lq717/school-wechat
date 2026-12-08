-- Approved and applied 2026-12-07: PG-managed storage, not an app-schema migration.
-- Also apply the separately recorded 20261207_exempt_storage_extensions.sql guard.
-- Run with the existing CloudBase control-plane storage administration role only.
-- Does not modify global authentication, existing policies, business tables, or runtime roles.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Plain INSERT deliberately fails if someone has created this bucket since the review.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('exempt','exempt',false,10485760,ARRAY['application/pdf','image/jpeg','image/png']);

CREATE POLICY sports_exempt_bucket_metadata ON storage.buckets
FOR SELECT TO authenticated
USING(id='exempt' AND nullif(auth.uid(),'') IS NOT NULL);

CREATE POLICY sports_exempt_owner_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK(
 bucket_id='exempt'
 AND nullif(auth.uid(),'') IS NOT NULL
 AND owner_id=auth.uid()
 AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'
);

CREATE POLICY sports_exempt_owner_select ON storage.objects
FOR SELECT TO authenticated
USING(bucket_id='exempt' AND nullif(auth.uid(),'') IS NOT NULL AND owner_id=auth.uid());

-- No anonymous read, no client UPDATE/DELETE, no public bucket.
-- College reviewers still require backend authorization before a short-lived download URL.
COMMIT;
