-- Follow-up hardening within the approved PDF/JPEG/PNG upload scope.
-- The native upload compatibility path must also be constrained by object name.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER POLICY sports_exempt_owner_insert ON storage.objects
WITH CHECK(
 bucket_id='exempt'
 AND nullif(auth.uid(),'') IS NOT NULL
 AND owner_id=auth.uid()
 AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+[.](pdf|jpe?g|png)$'
);
COMMIT;
