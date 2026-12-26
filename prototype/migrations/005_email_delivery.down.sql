BEGIN;
-- Prototype rollback only. Failed terminal jobs become expired, never requeued.
UPDATE declaration_private.email_outbox SET status='expired' WHERE status='failed';
UPDATE declaration_private.lifecycle_outbox SET status='expired' WHERE status='failed';
ALTER TABLE declaration_private.email_outbox DROP CONSTRAINT email_outbox_status_check;
ALTER TABLE declaration_private.email_outbox ADD CONSTRAINT email_outbox_status_check CHECK (status IN ('queued','sent','expired'));
ALTER TABLE declaration_private.lifecycle_outbox DROP CONSTRAINT lifecycle_outbox_status_check;
ALTER TABLE declaration_private.lifecycle_outbox ADD CONSTRAINT lifecycle_outbox_status_check CHECK (status IN ('queued','sent','expired'));
ALTER TABLE declaration_private.email_outbox DROP COLUMN transport_id, DROP COLUMN lease_token, DROP COLUMN lease_until, DROP COLUMN next_attempt_at, DROP COLUMN last_failure, DROP COLUMN provider_message_id, DROP COLUMN delivery_state, DROP COLUMN next_check_at;
ALTER TABLE declaration_private.lifecycle_outbox DROP COLUMN transport_id, DROP COLUMN lease_token, DROP COLUMN lease_until, DROP COLUMN next_attempt_at, DROP COLUMN last_failure, DROP COLUMN provider_message_id, DROP COLUMN delivery_state, DROP COLUMN next_check_at;
DROP TABLE declaration_private.mail_transport_cooldowns;
COMMIT;
