-- Synthetic staging only; no credentials or personal data.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
LOCK TABLE declaration_private.declarations, declaration_private.reference_reservations IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM declaration_private.declarations) OR (SELECT count(*) FROM declaration_private.reference_reservations) <> 5 THEN RAISE EXCEPTION 'Staging inventory changed'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='declaration_staging_runtime' AND NOT rolcanlogin) OR EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename='declaration_staging_runtime') THEN RAISE EXCEPTION 'Old role not fenced'; END IF;
 IF to_regclass('public.snr_synthetic_recovery_guard') IS NOT NULL OR to_regclass('declaration_private.synthetic_withdrawal_tasks') IS NOT NULL OR to_regclass('public.synthetic_trial_request_budget') IS NOT NULL OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname='declaration_trial_runtime') THEN RAISE EXCEPTION 'Unexpected existing guard or trial objects'; END IF;
END $$;
CREATE ROLE declaration_trial_runtime NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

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


ALTER TABLE declaration_private.synthetic_withdrawal_tasks
 ADD COLUMN lease_token uuid,
 ADD COLUMN lease_until timestamptz,
 ADD COLUMN next_attempt_at timestamptz,
 ADD CONSTRAINT synthetic_task_lease_pair CHECK ((lease_token IS NULL) = (lease_until IS NULL));

-- Local trial preparation only; do not apply to a hosted database without approval.
-- The initial rows must be created once by the trial operator and never reset
-- during a trial. Grant only EXECUTE on the function to the runtime role after
-- review; do not grant it direct table access.
CREATE TABLE synthetic_trial_request_budget (
  trial_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('r2_put', 'r2_read', 'r2_list', 'email_send', 'api_request', 'worker_request')),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  PRIMARY KEY (trial_id, kind)
);
REVOKE ALL ON TABLE public.synthetic_trial_request_budget FROM PUBLIC;

CREATE FUNCTION public.consume_synthetic_trial_attempt(p_trial text, p_kind text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer; maximum integer;
BEGIN
  IF p_trial IS DISTINCT FROM 'snr-website-integration-v1' THEN RETURN NULL; END IF;
  maximum := CASE p_kind WHEN 'r2_put' THEN 6 WHEN 'r2_read' THEN 120
    WHEN 'r2_list' THEN 2 WHEN 'email_send' THEN 8 WHEN 'api_request' THEN 120
    WHEN 'worker_request' THEN 4 ELSE NULL END;
  IF maximum IS NULL THEN RETURN NULL; END IF;
  UPDATE public.synthetic_trial_request_budget SET used = used + 1
    WHERE trial_id = p_trial AND kind = p_kind AND used < maximum
    RETURNING used INTO n;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.consume_synthetic_trial_attempt(text, text) FROM PUBLIC;


GRANT USAGE ON SCHEMA declaration_private TO declaration_trial_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA declaration_private TO declaration_trial_runtime;
GRANT INSERT ON declaration_private.reference_reservations, declaration_private.audit_events TO declaration_trial_runtime;
GRANT INSERT, UPDATE, DELETE ON declaration_private.declarations TO declaration_trial_runtime;
GRANT INSERT, DELETE ON declaration_private.confidential_details TO declaration_trial_runtime;
GRANT INSERT, UPDATE, DELETE ON declaration_private.pending_requests,
  declaration_private.email_outbox, declaration_private.lifecycle_outbox,
  declaration_private.card_credentials, declaration_private.card_material,
  declaration_private.card_sessions, declaration_private.action_tokens,
  declaration_private.installation_transfers, declaration_private.email_abuse_windows,
  declaration_private.mail_transport_cooldowns, declaration_private.synthetic_withdrawal_tasks TO declaration_trial_runtime;

-- REVIEW CANDIDATE ONLY. Never run without explicit hosted approval and preflight.
-- Run once, after migrations 009/010 and shared-budget.sql. A duplicate budget
-- row causes the transaction to fail; never reset a previously used budget.

INSERT INTO public.synthetic_trial_request_budget (trial_id, kind) VALUES
 ('snr-website-integration-v1', 'r2_put'),
 ('snr-website-integration-v1', 'r2_read'),
 ('snr-website-integration-v1', 'r2_list'),
 ('snr-website-integration-v1', 'email_send'),
 ('snr-website-integration-v1', 'api_request'),
 ('snr-website-integration-v1', 'worker_request');
GRANT DELETE ON declaration_private.declarations TO declaration_trial_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON declaration_private.synthetic_withdrawal_tasks TO declaration_trial_runtime;
GRANT EXECUTE ON FUNCTION public.consume_synthetic_trial_attempt(text, text) TO declaration_trial_runtime;

COMMIT;
