BEGIN;
ALTER TABLE declaration_private.synthetic_withdrawal_tasks DROP CONSTRAINT IF EXISTS synthetic_task_lease_pair,
 DROP COLUMN IF EXISTS lease_token, DROP COLUMN IF EXISTS lease_until, DROP COLUMN IF EXISTS next_attempt_at;
COMMIT;
