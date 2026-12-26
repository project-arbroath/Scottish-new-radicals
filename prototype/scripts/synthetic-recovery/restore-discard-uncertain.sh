#!/usr/bin/env bash
# DESTRUCTIVE, isolated synthetic test only. Never connects a restored DB to a site.
# The only implemented fail-closed policy discards ALL restored declarations.
set -euo pipefail
: "${SYNTHETIC_RESTORE_DATABASE_URL:?Set an EMPTY disposable local synthetic test database URL}"
: "${SYNTHETIC_BACKUP_FILE:?Set the synthetic encrypted backup path}"
node -e 'const u = new URL(process.env.SYNTHETIC_RESTORE_DATABASE_URL); if (!["postgres:", "postgresql:"].includes(u.protocol) || !["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname) || !/^\/[a-z0-9_]+_synthetic_test$/.test(u.pathname) || u.search || u.hash) process.exit(1)'
case "$SYNTHETIC_BACKUP_FILE" in /private/tmp/*|/tmp/*) ;; *) echo 'Only local synthetic temporary archives allowed' >&2; exit 1;; esac
test -f "$SYNTHETIC_BACKUP_FILE"
existing=$(psql "$SYNTHETIC_RESTORE_DATABASE_URL" -X -v ON_ERROR_STOP=1 -Atc "SELECT count(*) FROM pg_namespace WHERE nspname = 'declaration_private'")
if [[ "$existing" != 0 ]]; then echo 'Refusing a target containing declaration_private' >&2; exit 1; fi
# Create the fail-closed sentinel before loading any archive content. The local
# synthetic service refuses all operations while this table exists.
psql "$SYNTHETIC_RESTORE_DATABASE_URL" -X -v ON_ERROR_STOP=1 -c 'CREATE TABLE IF NOT EXISTS public.snr_synthetic_recovery_guard (blocked boolean NOT NULL DEFAULT true CHECK (blocked)); INSERT INTO public.snr_synthetic_recovery_guard(blocked) SELECT true WHERE NOT EXISTS (SELECT 1 FROM public.snr_synthetic_recovery_guard)' >/dev/null
completed=0
cleanup_failed_restore() {
  if [[ "$completed" != 1 ]]; then
    echo 'Restore failed: attempting to remove the incomplete synthetic schema. Keep the database isolated.' >&2
    psql "$SYNTHETIC_RESTORE_DATABASE_URL" -X -v ON_ERROR_STOP=1 -c 'DROP SCHEMA IF EXISTS declaration_private CASCADE' >/dev/null 2>&1 || true
  fi
}
trap cleanup_failed_restore EXIT
printf 'Restoring only to an isolated local synthetic database. Do not connect an application.\n'
gpg --batch --decrypt "$SYNTHETIC_BACKUP_FILE" | pg_restore --exit-on-error --no-owner --no-privileges --dbname="$SYNTHETIC_RESTORE_DATABASE_URL"
# With no trustworthy independent withdrawal history, every restored declaration
# is uncertain. This transaction retains local number reservations only; it does
# NOT prove the independent number register is complete or allow issuance.
psql "$SYNTHETIC_RESTORE_DATABASE_URL" -X -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
DELETE FROM declaration_private.pending_requests;
DELETE FROM declaration_private.declarations;
DELETE FROM declaration_private.email_abuse_windows;
DELETE FROM declaration_private.mail_transport_cooldowns;
DELETE FROM declaration_private.audit_events;
DO $$ BEGIN
  IF to_regclass('declaration_private.synthetic_withdrawal_outbox') IS NOT NULL THEN
    DELETE FROM declaration_private.synthetic_withdrawal_outbox;
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM declaration_private.declarations)
     OR EXISTS (SELECT 1 FROM declaration_private.confidential_details)
     OR EXISTS (SELECT 1 FROM declaration_private.card_credentials)
     OR EXISTS (SELECT 1 FROM declaration_private.card_sessions)
     OR EXISTS (SELECT 1 FROM declaration_private.action_tokens)
     OR EXISTS (SELECT 1 FROM declaration_private.pending_requests) THEN
    RAISE EXCEPTION 'Synthetic fail-closed cleanup incomplete';
  END IF;
END $$;
COMMIT;
SQL
completed=1
printf 'All restored declarations discarded. DO NOT ENABLE THIS DATABASE.\n'
printf 'Independent number-register completeness remains unverified.\n'
