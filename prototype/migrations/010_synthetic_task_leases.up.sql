BEGIN;
ALTER TABLE declaration_private.synthetic_withdrawal_tasks
 ADD COLUMN lease_token uuid,
 ADD COLUMN lease_until timestamptz,
 ADD COLUMN next_attempt_at timestamptz,
 ADD CONSTRAINT synthetic_task_lease_pair CHECK ((lease_token IS NULL) = (lease_until IS NULL));
COMMIT;
