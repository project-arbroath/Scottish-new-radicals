#!/bin/bash
set -euo pipefail
umask 077
base=$(mktemp -d /private/tmp/snr-three-layer-XXXXXXXX)
mkdir "$base/socket"
pg=/opt/homebrew/opt/postgresql@17/bin
"$pg/initdb" -D "$base/db" -U synthetic --auth=trust --no-instructions >"$base/init.log"
started=0
cleanup() { if [[ "$started" == 1 ]]; then "$pg/pg_ctl" -D "$base/db" -m fast -w stop >/dev/null; fi; }
trap cleanup EXIT
"$pg/pg_ctl" -D "$base/db" -l "$base/db.log" -o "-c listen_addresses='127.0.0.1' -c unix_socket_directories='$base/socket,/private/tmp' -p 55483" -w start >/dev/null
started=1
for db in website_synthetic_test three_layer_synthetic_test integration_synthetic_test integrated_routes_synthetic_test prepared_routes_synthetic_test staging_grants_synthetic_test reset_synthetic_test; do "$pg/createdb" -h "$base/socket" -p 55483 -U synthetic "$db"; done
export SNR_THREE_LAYER_SOCKET="$base/socket"
export PROTOTYPE_TEST_DATABASE_URL='postgresql://synthetic@127.0.0.1:55483/website_synthetic_test'
cd /Users/david/Documents/new-radicals-site/.worktrees/website-integration-local/prototype
node --test --test-concurrency=1 test/*.test.cjs > "$base/results.log" 2>&1 || { tail -100 "$base/results.log"; exit 1; }
tail -12 "$base/results.log"
