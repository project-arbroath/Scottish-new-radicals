BEGIN;
ALTER TABLE declaration_private.action_tokens DROP CONSTRAINT action_tokens_purpose_check;
ALTER TABLE declaration_private.action_tokens ADD CONSTRAINT action_tokens_purpose_check
 CHECK (purpose IN ('recovery','replacement','withdrawal','email_change_old','email_change_new'));
CREATE UNIQUE INDEX one_open_action ON declaration_private.action_tokens (declaration_id,purpose) WHERE consumed_at IS NULL;
CREATE TABLE declaration_private.card_material (
 declaration_id uuid PRIMARY KEY REFERENCES declaration_private.declarations ON DELETE CASCADE,
 encrypted_material jsonb NOT NULL CHECK (jsonb_typeof(encrypted_material)='object')
);
CREATE TABLE declaration_private.card_sessions (
 session_digest bytea PRIMARY KEY CHECK (octet_length(session_digest)=32),
 declaration_id uuid NOT NULL REFERENCES declaration_private.declarations ON DELETE CASCADE,
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK (expires_at>created_at),
 revoked_at timestamptz
);
CREATE INDEX card_session_expiry ON declaration_private.card_sessions (expires_at);
CREATE TABLE declaration_private.lifecycle_outbox (
 request_id uuid PRIMARY KEY,
 token_digest bytea NOT NULL UNIQUE REFERENCES declaration_private.action_tokens ON DELETE CASCADE,
 encrypted_message jsonb,
 status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','expired')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
 CHECK ((status='queued')=(encrypted_message IS NOT NULL))
);
REVOKE ALL ON declaration_private.card_material, declaration_private.card_sessions, declaration_private.lifecycle_outbox FROM PUBLIC;
COMMIT;
