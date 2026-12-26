-- Enable only the separate synthetic trial role after a guarded preflight.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
LOCK TABLE declaration_private.declarations, declaration_private.reference_reservations, declaration_private.synthetic_withdrawal_tasks, public.synthetic_trial_request_budget IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM declaration_private.declarations) OR (SELECT count(*) FROM declaration_private.reference_reservations) <> 5 OR EXISTS (SELECT 1 FROM declaration_private.synthetic_withdrawal_tasks) THEN RAISE EXCEPTION 'Unexpected synthetic trial inventory'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='declaration_staging_runtime' AND NOT rolcanlogin) OR EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename='declaration_staging_runtime') THEN RAISE EXCEPTION 'Old staging role not fenced'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='declaration_trial_runtime' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Trial role is not in the expected state'; END IF;
 IF to_regclass('public.snr_synthetic_recovery_guard') IS NOT NULL THEN RAISE EXCEPTION 'Recovery guard present; stop'; END IF;
 IF (SELECT count(*) FROM public.synthetic_trial_request_budget WHERE trial_id='snr-website-integration-v1' AND used=0) <> 6 OR (SELECT count(*) FROM public.synthetic_trial_request_budget WHERE trial_id='snr-website-integration-v1') <> 6 THEN RAISE EXCEPTION 'Trial limits are not fresh'; END IF;
END $$;
ALTER ROLE declaration_trial_runtime LOGIN;
COMMIT;
