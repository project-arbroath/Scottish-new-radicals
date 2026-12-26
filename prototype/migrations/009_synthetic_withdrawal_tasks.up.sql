BEGIN;
-- Synthetic-only trial. No names, addresses, credentials or declaration FK.
CREATE TABLE declaration_private.synthetic_withdrawal_tasks (
  event_id uuid PRIMARY KEY,
  public_reference text NOT NULL CHECK (public_reference ~ '^[0-9]{12}$'),
  requested_at timestamptz NOT NULL,
  marker_recorded_at timestamptz,
  notification_accepted_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text CHECK (last_error IS NULL OR last_error IN ('marker', 'notification', 'marker_and_notification'))
);
REVOKE ALL ON declaration_private.synthetic_withdrawal_tasks FROM PUBLIC;
COMMIT;
