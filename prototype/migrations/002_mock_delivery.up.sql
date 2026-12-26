BEGIN;
-- Encrypted short-lived payload is necessary for post-commit delivery retry.
-- It includes the raw action token; only its digest lives in pending_requests.
CREATE TABLE declaration_private.email_outbox (
  request_id uuid PRIMARY KEY REFERENCES declaration_private.pending_requests ON DELETE CASCADE,
  encrypted_message jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'expired')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  CHECK ((status = 'queued') = (encrypted_message IS NOT NULL))
);
REVOKE ALL ON declaration_private.email_outbox FROM PUBLIC;
COMMIT;
