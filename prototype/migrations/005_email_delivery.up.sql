BEGIN;
ALTER TABLE declaration_private.email_outbox DROP CONSTRAINT email_outbox_status_check;
ALTER TABLE declaration_private.email_outbox ADD CONSTRAINT email_outbox_status_check CHECK (status IN ('queued','sent','expired','failed'));
ALTER TABLE declaration_private.lifecycle_outbox DROP CONSTRAINT lifecycle_outbox_status_check;
ALTER TABLE declaration_private.lifecycle_outbox ADD CONSTRAINT lifecycle_outbox_status_check CHECK (status IN ('queued','sent','expired','failed'));
ALTER TABLE declaration_private.email_outbox
 ADD COLUMN transport_id text NOT NULL DEFAULT 'mock',
 ADD COLUMN lease_token uuid,
 ADD COLUMN lease_until timestamptz,
 ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT '-infinity',
 ADD COLUMN last_failure text,
 ADD COLUMN provider_message_id uuid,
 ADD COLUMN delivery_state text,
 ADD COLUMN next_check_at timestamptz NOT NULL DEFAULT 'infinity';
ALTER TABLE declaration_private.lifecycle_outbox
 ADD COLUMN transport_id text NOT NULL DEFAULT 'mock',
 ADD COLUMN lease_token uuid,
 ADD COLUMN lease_until timestamptz,
 ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT '-infinity',
 ADD COLUMN last_failure text,
 ADD COLUMN provider_message_id uuid,
 ADD COLUMN delivery_state text,
 ADD COLUMN next_check_at timestamptz NOT NULL DEFAULT 'infinity';
CREATE TABLE declaration_private.mail_transport_cooldowns (
 transport_id text PRIMARY KEY,
 blocked_until timestamptz NOT NULL,
 reason text NOT NULL
);
REVOKE ALL ON declaration_private.mail_transport_cooldowns FROM PUBLIC;
COMMIT;
