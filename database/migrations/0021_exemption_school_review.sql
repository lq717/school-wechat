BEGIN;

ALTER TABLE fitness.exempt_applications
  ADD COLUMN college_reviewer_id uuid REFERENCES fitness.accounts(id),
  ADD COLUMN college_reviewed_at timestamptz,
  ADD COLUMN college_review_reason text CHECK (char_length(btrim(college_review_reason)) BETWEEN 2 AND 500),
  DROP CONSTRAINT exempt_applications_status_check;

ALTER TABLE fitness.exempt_applications
  ADD CONSTRAINT exempt_applications_status_check
    CHECK (status IN ('pending', 'pending_school', 'approved', 'rejected', 'withdrawn')),
  ADD CONSTRAINT exempt_applications_college_review_check CHECK (
    (college_reviewer_id IS NULL AND college_reviewed_at IS NULL AND college_review_reason IS NULL)
    OR
    (college_reviewer_id IS NOT NULL AND college_reviewed_at IS NOT NULL AND college_review_reason IS NOT NULL)
  ),
  ADD CONSTRAINT exempt_applications_pending_school_check CHECK (
    status <> 'pending_school' OR (college_reviewed_at IS NOT NULL AND reviewer_id IS NULL AND review_reason IS NULL)
  );

DROP INDEX fitness.exempt_applications_active_uq;
CREATE UNIQUE INDEX exempt_applications_active_uq
  ON fitness.exempt_applications (student_id, round_id)
  WHERE status IN ('pending', 'pending_school', 'approved');

ALTER TABLE fitness.exempt_events
  DROP CONSTRAINT exempt_events_action_check,
  ADD CONSTRAINT exempt_events_action_check
    CHECK (action IN ('submit', 'withdraw', 'college_approve', 'approve', 'reject'));

INSERT INTO fitness.schema_migrations(version) VALUES ('0021_exemption_school_review');
COMMIT;
