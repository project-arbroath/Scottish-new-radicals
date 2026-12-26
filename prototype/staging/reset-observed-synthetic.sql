-- Authorised synthetic staging reset; run only after confirming the target and preconditions.
-- Confirm target, disable writers, inspect complete FK metadata and take a
-- suitable synthetic-only rollback snapshot before execution. No TRUNCATE.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';
LOCK TABLE declaration_private.declarations, declaration_private.pending_requests,
  declaration_private.confidential_details, declaration_private.card_credentials,
  declaration_private.card_material, declaration_private.card_sessions,
  declaration_private.action_tokens, declaration_private.installation_transfers,
  declaration_private.email_outbox, declaration_private.lifecycle_outbox,
  declaration_private.reference_reservations IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE n integer; actual integer; item record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='declaration_staging_runtime' AND NOT rolcanlogin) OR
     EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename='declaration_staging_runtime') OR
     EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
       WHERE ns.nspname='declaration_private' AND c.relkind IN ('r','p','v','m','f') AND
        (has_table_privilege('declaration_staging_runtime',c.oid,'INSERT') OR
         has_table_privilege('declaration_staging_runtime',c.oid,'UPDATE') OR
         has_table_privilege('declaration_staging_runtime',c.oid,'DELETE') OR
         has_table_privilege('declaration_staging_runtime',c.oid,'TRUNCATE'))) THEN
    RAISE EXCEPTION 'Old staging writer is not fenced; stop';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolcanlogin
     AND r.rolname NOT IN ('postgres','supabase_admin',current_user)
     AND (has_table_privilege(r.oid,'declaration_private.declarations','INSERT') OR
          has_table_privilege(r.oid,'declaration_private.declarations','UPDATE') OR
          has_table_privilege(r.oid,'declaration_private.declarations','DELETE'))) THEN
    RAISE EXCEPTION 'Unexpected declaration writer; stop';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint con
      WHERE con.contype='f'
        AND con.confrelid IN ('declaration_private.declarations'::regclass,
          'declaration_private.action_tokens'::regclass, 'declaration_private.card_sessions'::regclass,
          'declaration_private.card_credentials'::regclass, 'declaration_private.installation_transfers'::regclass,
          'declaration_private.lifecycle_outbox'::regclass, 'declaration_private.card_material'::regclass,
          'declaration_private.confidential_details'::regclass)
        AND con.conrelid NOT IN ('declaration_private.action_tokens'::regclass,
          'declaration_private.card_credentials'::regclass, 'declaration_private.card_material'::regclass,
          'declaration_private.card_sessions'::regclass, 'declaration_private.confidential_details'::regclass,
          'declaration_private.installation_transfers'::regclass, 'declaration_private.pending_requests'::regclass,
          'declaration_private.lifecycle_outbox'::regclass)) THEN
    RAISE EXCEPTION 'Unexpected linked table; stop';
  END IF;
  IF to_regclass('public.snr_synthetic_recovery_guard') IS NOT NULL THEN
    RAISE EXCEPTION 'Recovery guard is present; stop';
  END IF;
  -- Stop before new withdrawal evidence is introduced, even if it is empty.
  IF to_regclass('declaration_private.synthetic_withdrawal_tasks') IS NOT NULL OR
     to_regclass('declaration_private.synthetic_withdrawal_outbox') IS NOT NULL THEN
    RAISE EXCEPTION 'New withdrawal-evidence table exists; stop';
  END IF;
  SELECT count(*) INTO n FROM declaration_private.declarations;
  IF n NOT IN (0, 5) OR EXISTS (
    SELECT 1 FROM declaration_private.declarations WHERE status <> 'withdrawn'
      OR declaration_version <> 'synthetic-v1'
      OR consent_version NOT IN ('synthetic-v1','synthetic-allowlist-v1')
  ) THEN RAISE EXCEPTION 'Declaration inventory changed; stop'; END IF;
  IF (SELECT count(*) FROM declaration_private.reference_reservations) <> 5 OR
     EXISTS (SELECT 1 FROM declaration_private.pending_requests) OR
     EXISTS (SELECT 1 FROM declaration_private.email_outbox) THEN
    RAISE EXCEPTION 'Reservation or pending inventory changed; stop';
  END IF;
  FOR item IN SELECT * FROM (VALUES
    ('confidential_details',0),('card_credentials',5),('card_material',0),
    ('card_sessions',8),('action_tokens',8),('installation_transfers',3),('lifecycle_outbox',8)
  ) AS expected(name, original_count) LOOP
    EXECUTE format('SELECT count(*) FROM declaration_private.%I',item.name) INTO actual;
    IF actual <> (CASE WHEN n=5 THEN item.original_count ELSE 0 END) THEN
      RAISE EXCEPTION 'Linked record inventory changed; stop';
    END IF;
  END LOOP;
  DELETE FROM declaration_private.declarations WHERE declaration_version='synthetic-v1'
    AND consent_version IN ('synthetic-v1','synthetic-allowlist-v1') AND status='withdrawn';
  IF EXISTS (SELECT 1 FROM declaration_private.declarations) OR
     EXISTS (SELECT 1 FROM declaration_private.card_credentials) OR
     EXISTS (SELECT 1 FROM declaration_private.card_sessions) OR
     EXISTS (SELECT 1 FROM declaration_private.action_tokens) OR
     EXISTS (SELECT 1 FROM declaration_private.installation_transfers) OR
     EXISTS (SELECT 1 FROM declaration_private.lifecycle_outbox) OR
     (SELECT count(*) FROM declaration_private.reference_reservations) <> 5 THEN
    RAISE EXCEPTION 'Reset postcondition failed; stop';
  END IF;
END $$;
COMMIT;
