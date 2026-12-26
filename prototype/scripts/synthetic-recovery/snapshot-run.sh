#!/usr/bin/env bash
# One synthetic-only scheduled run. No upload, remote retention, or production use.
set -euo pipefail
umask 077
: "${SYNTHETIC_DATABASE_URL:?Set the synthetic database URL}"
: "${SYNTHETIC_GPG_RECIPIENT:?Set the synthetic encryption key fingerprint}"
: "${SYNTHETIC_SNAPSHOT_DIR:?Set a dedicated local snapshot directory}"
case "$SYNTHETIC_SNAPSHOT_DIR" in /private/tmp/*|/tmp/*) ;; *) echo 'Snapshots must be in a synthetic temporary directory' >&2; exit 1;; esac
mkdir -p "$SYNTHETIC_SNAPSHOT_DIR"
lock="$SYNTHETIC_SNAPSHOT_DIR/.snapshot-lock"
if ! mkdir "$lock"; then echo 'Snapshot already running or stale lock: inspect before retrying' >&2; exit 1; fi
trap 'rmdir "$lock"' EXIT
stamp=$(date -u +%Y%m%dT%H%M%SZ)
day=${stamp:0:8}
hourly="$SYNTHETIC_SNAPSHOT_DIR/hourly-$stamp.dump.gpg"
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SYNTHETIC_BACKUP_FILE="$hourly" "$script_dir/backup.sh"
# One daily recovery point per UTC date; use the same encrypted bytes.
if ! compgen -G "$SYNTHETIC_SNAPSHOT_DIR/daily-$day"'T*.dump.gpg' >/dev/null; then
  ln "$hourly" "$SYNTHETIC_SNAPSHOT_DIR/daily-$stamp.dump.gpg"
fi
printf 'Synthetic snapshot created: %s\n' "${hourly##*/}"
printf 'No upload or expiration has been performed.\n'
