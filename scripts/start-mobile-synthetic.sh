#!/bin/bash
# Disposable local synthetic preview. Do not point at an existing database.
set -euo pipefail
umask 077
root=$(mktemp -d /private/tmp/snr-mobile-preview-XXXXXXXX)
lan_ip=$(ipconfig getifaddr en0)
if [[ ! "$lan_ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then printf 'No local Wi-Fi address found.\n' >&2; exit 1; fi
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$root/server.key" -out "$root/server.crt" -days 1 -subj '/CN=SNR synthetic local preview' -addext "subjectAltName=IP:$lan_ip" >/dev/null 2>&1
mkdir -m 700 "$root/socket"
pg=/opt/homebrew/opt/postgresql@17/bin
workspace=$(cd "$(dirname "$0")/.." && pwd)
started=0
cleanup() { if [[ "$started" == 1 ]]; then "$pg/pg_ctl" -D "$root/postgres" -m fast -w stop >/dev/null || printf 'Could not stop the local test database.\n' >&2; fi; }
trap cleanup EXIT
"$workspace/node_modules/.bin/eleventy" --quiet
"$pg/initdb" -D "$root/postgres" -U synthetic --auth=trust --no-instructions >"$root/initdb.log"
"$pg/pg_ctl" -D "$root/postgres" -l "$root/postgres.log" -o "-c listen_addresses='' -c unix_socket_directories=$root/socket -p 55486" -w start >/dev/null
started=1
"$pg/createdb" -h "$root/socket" -p 55486 -U synthetic declaration_demo_synthetic
for migration in "$workspace"/prototype/migrations/00[1-9]_*.up.sql "$workspace"/prototype/migrations/010_*.up.sql; do
  "$pg/psql" -X -v ON_ERROR_STOP=1 -h "$root/socket" -p 55486 -U synthetic -d declaration_demo_synthetic -f "$migration" > /dev/null
done
export PROTOTYPE_SYNTHETIC_ONLY=true
export PROTOTYPE_DATABASE_URL="postgresql://synthetic@localhost:55486/declaration_demo_synthetic?host=$root/socket"
export PROTOTYPE_APP_ORIGIN="https://$lan_ip:3100"
export PROTOTYPE_LAN_TEST=true
export PROTOTYPE_TLS_CERT_FILE="$root/server.crt"
export PROTOTYPE_TLS_KEY_FILE="$root/server.key"
export MAIL_PROVIDER=mock
export DETAILS_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export EMAIL_LOOKUP_HMAC_KEY="$(openssl rand -hex 32)"
printf 'Synthetic mobile preview: %s/\nUse invented data only. Press Control-C to stop.\n' "$PROTOTYPE_APP_ORIGIN"
node "$workspace/prototype/demo.cjs"
