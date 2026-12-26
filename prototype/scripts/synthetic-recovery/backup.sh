#!/usr/bin/env bash
# Local synthetic experiment only; not an operational backup service.
set -euo pipefail
umask 077
: "${SYNTHETIC_DATABASE_URL:?Set the synthetic database URL}"
: "${SYNTHETIC_GPG_RECIPIENT:?Set the test encryption key fingerprint}"
: "${SYNTHETIC_BACKUP_FILE:?Set the output filename}"
node -e 'const u = new URL(process.env.SYNTHETIC_DATABASE_URL); if (!["postgres:", "postgresql:"].includes(u.protocol) || !["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname) || !/^\/[a-z0-9_]+_synthetic_test$/.test(u.pathname) || u.search || u.hash) process.exit(1)'
if [[ ! "$SYNTHETIC_GPG_RECIPIENT" =~ ^[a-fA-F0-9]{40,64}$ ]]; then echo 'Use a full local test key fingerprint' >&2; exit 1; fi
if [[ -e "$SYNTHETIC_BACKUP_FILE" ]]; then echo 'Refusing to overwrite an existing backup' >&2; exit 1; fi
partial="${SYNTHETIC_BACKUP_FILE}.partial.$$"
trap 'rm -f "$partial"' EXIT
pg_dump --format=custom --no-owner --no-privileges --dbname="$SYNTHETIC_DATABASE_URL" | gpg --batch --yes --no-auto-key-retrieve --auto-key-locate clear --trust-model always --recipient "$SYNTHETIC_GPG_RECIPIENT" --encrypt --output "$partial"
test -s "$partial"
# An exclusive hard link makes duplicate output names fail instead of overwriting.
ln "$partial" "$SYNTHETIC_BACKUP_FILE"
rm -f "$partial"
trap - EXIT
