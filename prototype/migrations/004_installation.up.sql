BEGIN;
ALTER TABLE declaration_private.card_sessions ADD COLUMN offline_opt_in boolean NOT NULL DEFAULT false;
CREATE TABLE declaration_private.installation_transfers (
 token_digest bytea PRIMARY KEY CHECK (octet_length(token_digest)=32),
 source_session_digest bytea NOT NULL REFERENCES declaration_private.card_sessions ON DELETE CASCADE,
 declaration_id uuid NOT NULL REFERENCES declaration_private.declarations ON DELETE CASCADE,
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK (expires_at>created_at),
 consumed_at timestamptz
);
CREATE UNIQUE INDEX one_open_installation_transfer ON declaration_private.installation_transfers(source_session_digest) WHERE consumed_at IS NULL;
REVOKE ALL ON declaration_private.installation_transfers FROM PUBLIC;
COMMIT;
