#!/bin/bash
set -euo pipefail
umask 077
base=$(mktemp -d /private/tmp/snr-migration-XXXXXXXX)
mkdir "$base/socket"
pg=/opt/homebrew/opt/postgresql@17/bin
"$pg/initdb" -D "$base/db" -U synthetic --auth=trust --no-instructions >"$base/init.log"
started=0
cleanup() { if [[ "$started" == 1 ]]; then "$pg/pg_ctl" -D "$base/db" -m fast -w stop >/dev/null; fi; }
trap cleanup EXIT
"$pg/pg_ctl" -D "$base/db" -l "$base/db.log" -o "-c listen_addresses='' -c unix_socket_directories='$base/socket' -p 55484" -w start >/dev/null
started=1
psql=("$pg/psql" -h "$base/socket" -p 55484 -U synthetic -d postgres -X -v ON_ERROR_STOP=1 -q)
for file in prototype/migrations/00{1,2,3,4,5,6,7}_*.up.sql; do "${psql[@]}" -f "$file" >/dev/null; done
"${psql[@]}" -c "CREATE ROLE declaration_staging_runtime NOLOGIN; INSERT INTO declaration_private.reference_reservations SELECT lpad(n::text,12,'0') FROM generate_series(1,5) n;" >/dev/null
"${psql[@]}" -f prototype/staging/apply-trial-migration.sql >/dev/null
"${psql[@]}" -Atc "SELECT NOT rolcanlogin FROM pg_roles WHERE rolname='declaration_trial_runtime'" | grep -qx t
"${psql[@]}" -Atc "SELECT count(*) FROM public.synthetic_trial_request_budget WHERE used=0" | grep -qx 6
"${psql[@]}" -Atc "SELECT count(*) FROM declaration_private.reference_reservations" | grep -qx 5
if "${psql[@]}" -f prototype/staging/apply-trial-migration.sql >"$base/repeat.log" 2>&1; then exit 1; fi
"${psql[@]}" -f prototype/staging/enable-trial-role.sql >/dev/null
"${psql[@]}" -Atc "SELECT rolcanlogin FROM pg_roles WHERE rolname='declaration_trial_runtime'" | grep -qx t
if "${psql[@]}" -f prototype/staging/enable-trial-role.sql >"$base/enable-repeat.log" 2>&1; then exit 1; fi
printf '%s\n' 'Local migration test passed: role enabled only after preflight, budgets initialised, reservations retained, repeats refused.'
