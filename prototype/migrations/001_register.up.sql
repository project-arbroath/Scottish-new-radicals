BEGIN;
CREATE SCHEMA declaration_private;
REVOKE ALL ON SCHEMA declaration_private FROM PUBLIC;

-- Reserved references are deliberately separate from erasable personal details.
-- Their post-withdrawal retention still requires privacy review.
CREATE TABLE declaration_private.reference_reservations (
  public_reference text PRIMARY KEY CHECK (public_reference ~ '^[0-9]{12}$')
);

CREATE TABLE declaration_private.declaration_versions (
  version text PRIMARY KEY,
  fixed_text text NOT NULL,
  text_sha256 bytea NOT NULL CHECK (octet_length(text_sha256) = 32)
);
CREATE TABLE declaration_private.consent_versions (
  version text PRIMARY KEY,
  fixed_text text NOT NULL,
  text_sha256 bytea NOT NULL CHECK (octet_length(text_sha256) = 32)
);

CREATE TABLE declaration_private.declarations (
  id uuid PRIMARY KEY,
  public_reference text NOT NULL UNIQUE REFERENCES declaration_private.reference_reservations,
  affirmed_at timestamptz NOT NULL,
  verification_type text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'withdrawn', 'invalidated')),
  declaration_version text NOT NULL REFERENCES declaration_private.declaration_versions,
  consent_version text NOT NULL REFERENCES declaration_private.consent_versions,
  consent_action text NOT NULL CHECK (consent_action = 'explicit_checkbox_and_confirmation'),
  consented_at timestamptz NOT NULL
);

CREATE TABLE declaration_private.confidential_details (
  declaration_id uuid PRIMARY KEY REFERENCES declaration_private.declarations ON DELETE CASCADE,
  email_lookup bytea NOT NULL UNIQUE CHECK (octet_length(email_lookup) = 32),
  -- AEAD envelope: key version, nonce, ciphertext, authentication tag.
  encrypted_details jsonb NOT NULL CHECK (jsonb_typeof(encrypted_details) = 'object')
);

CREATE TABLE declaration_private.pending_requests (
  id uuid PRIMARY KEY,
  email_lookup bytea NOT NULL UNIQUE CHECK (octet_length(email_lookup) = 32),
  encrypted_details jsonb NOT NULL,
  confirmation_digest bytea NOT NULL UNIQUE CHECK (octet_length(confirmation_digest) = 32),
  declaration_version text NOT NULL REFERENCES declaration_private.declaration_versions,
  consent_version text NOT NULL REFERENCES declaration_private.consent_versions,
  consented_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  consumed_at timestamptz,
  declaration_id uuid REFERENCES declaration_private.declarations,
  CHECK ((consumed_at IS NULL) = (declaration_id IS NULL))
);
CREATE INDEX pending_expiry ON declaration_private.pending_requests (expires_at);

CREATE TABLE declaration_private.card_credentials (
  credential_digest bytea PRIMARY KEY CHECK (octet_length(credential_digest) = 32),
  declaration_id uuid NOT NULL REFERENCES declaration_private.declarations ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX one_current_card ON declaration_private.card_credentials (declaration_id)
  WHERE revoked_at IS NULL;

CREATE TABLE declaration_private.action_tokens (
  token_digest bytea PRIMARY KEY CHECK (octet_length(token_digest) = 32),
  declaration_id uuid NOT NULL REFERENCES declaration_private.declarations ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('recovery', 'withdrawal', 'email_change_old', 'email_change_new')),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  consumed_at timestamptz
);
CREATE INDEX action_expiry ON declaration_private.action_tokens (expires_at);

CREATE TABLE declaration_private.audit_events (
  event_id uuid PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  action text NOT NULL CHECK (action IN ('confirmation', 'recovery', 'withdrawal', 'replacement', 'retention', 'email_delivery')),
  actor_category text NOT NULL CHECK (actor_category IN ('declarant', 'service', 'administrator')),
  outcome text NOT NULL CHECK (outcome IN ('success', 'rejected', 'deferred'))
);

-- Narrow interfaces, no names or email lookup in verification/statistics output.
CREATE VIEW declaration_private.active_total AS
  SELECT count(*) AS active_declarations FROM declaration_private.declarations WHERE status = 'active';
CREATE VIEW declaration_private.valid_credentials AS
  SELECT c.credential_digest, d.public_reference
  FROM declaration_private.card_credentials c
  JOIN declaration_private.declarations d ON d.id = c.declaration_id
  WHERE c.revoked_at IS NULL AND d.status = 'active';

REVOKE ALL ON ALL TABLES IN SCHEMA declaration_private FROM PUBLIC;
-- Provision actual login roles and narrow grants separately; no default app role.
COMMIT;
