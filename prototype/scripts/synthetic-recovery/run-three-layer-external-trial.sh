#!/bin/bash
# Local, manual, synthetic-only trial. No existing database, scheduler or cleanup.
set -euo pipefail
umask 077
if [[ "${SNR_TRIAL_MODE:-}" != simulation && !( "${SNR_TRIAL_MODE:-}" == external && "${SNR_EXTERNAL_TRIAL_APPROVED:-}" == yes ) ]]; then
  echo 'Select simulation, or obtain approval before using external mode.' >&2; exit 1
fi
root=$(mktemp -d /private/tmp/snr-external-trial-XXXXXXXX)
mkdir -m 700 "$root/socket"
pg=/opt/homebrew/opt/postgresql@17/bin
"$pg/initdb" -D "$root/postgres" -U synthetic --auth=trust --no-instructions >"$root/initdb.log"
started=0
cleanup() {
  if [[ "$started" == 1 ]]; then "$pg/pg_ctl" -D "$root/postgres" -m fast -w stop >/dev/null || echo 'Local synthetic database may need manual stopping.' >&2; fi
}
trap cleanup EXIT
"$pg/pg_ctl" -D "$root/postgres" -l "$root/postgres.log" -o "-c listen_addresses='' -c unix_socket_directories=$root/socket -p 55484" -w start >/dev/null
started=1
"$pg/createdb" -h "$root/socket" -p 55484 -U synthetic external_trial_synthetic_test
export SNR_TRIAL_SOCKET="$root/socket"
export NODE_PATH=/Users/david/Documents/new-radicals-site/.worktrees/declaration-prototype/prototype/node_modules
printf 'Isolated synthetic workspace: %s\n' "$root"
node "$(dirname "$0")/run-three-layer-external-trial.cjs"
