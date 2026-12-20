BEGIN;
CREATE TABLE declaration_private.email_abuse_windows (
 bucket text NOT NULL,
 identity_digest bytea NOT NULL,
 expires_at timestamptz NOT NULL,
 requests integer NOT NULL CHECK (requests > 0),
 PRIMARY KEY (bucket, identity_digest)
);
CREATE INDEX email_abuse_expiry ON declaration_private.email_abuse_windows (expires_at);
REVOKE ALL ON declaration_private.email_abuse_windows FROM PUBLIC;
COMMIT;
