BEGIN;
-- Temporary, pseudonymous evidence; no foreign key so live deletion does not erase it.
-- Synthetic experiment only. This table is NOT an independently durable journal.
CREATE TABLE declaration_private.synthetic_withdrawal_outbox (
  event_id uuid PRIMARY KEY,
  declaration_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  encrypted_evidence bytea,
  exported_at timestamptz
);
REVOKE ALL ON declaration_private.synthetic_withdrawal_outbox FROM PUBLIC;
COMMIT;
