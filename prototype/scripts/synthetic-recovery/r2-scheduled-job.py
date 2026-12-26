#!/usr/bin/env python3
"""One unattended synthetic-only R2 backup job for a scheduler, not production."""
import importlib.util
import os
from pathlib import Path
import re
import sys
import synthetic_healthchecks

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('r2scheduler', HERE / 'r2-scheduler.py')
scheduler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scheduler)


def main():
    # Remove credentials from this process's environment before starting backup
    # child processes; curl receives them only through its configuration stdin.
    account = os.environ.pop('SYNTHETIC_R2_ACCOUNT_ID', '').strip().lower()
    access = os.environ.pop('SYNTHETIC_R2_ACCESS_KEY', '').strip()
    secret = os.environ.pop('SYNTHETIC_R2_SECRET_KEY', '').strip()
    check_id = os.environ.pop('SYNTHETIC_HEALTHCHECK_UUID', '').strip().lower()
    if os.environ.get('SYNTHETIC_JOB_OPT_IN') != 'yes':
        print('Synthetic job opt-in missing; no request made.', file=sys.stderr)
        return 1
    if not re.fullmatch(r'[0-9a-f]{32}', account) or not re.fullmatch(r'[A-Za-z0-9]{16,128}', access) or not re.fullmatch(r'[A-Za-z0-9/+=]{16,256}', secret):
        print('Synthetic R2 configuration missing or invalid; no request made.', file=sys.stderr)
        return 1
    if not synthetic_healthchecks.UUID.fullmatch(check_id):
        print('Synthetic independent heartbeat is not configured; no request made.', file=sys.stderr)
        return 1
    path = Path(os.environ.get('SYNTHETIC_SNAPSHOT_DIR', ''))
    if not path.is_absolute() or not (str(path).startswith('/private/tmp/') or str(path).startswith('/tmp/')):
        print('Synthetic snapshot directory must be a local temporary path.', file=sys.stderr)
        return 1
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    config = f'user = "{access}:{secret}"\naws-sigv4 = "aws:amz:auto:s3"\n'
    store = scheduler.R2(account, config)
    monitor = path.parent / f'{path.name}-heartbeat'
    success = scheduler.supervised_run(store, path, monitor)
    try:
        synthetic_healthchecks.signal(check_id, failed=not success)
    except (ValueError, RuntimeError):
        print('Synthetic heartbeat delivery failed; the independent monitor must alert on its absence.', file=sys.stderr)
        return 1
    if not success:
        print('Synthetic scheduled job failed; an independently configured monitor must notify an operator.', file=sys.stderr)
    return 0 if success else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError) as exc:
        print(f'Synthetic job stopped: {exc}', file=sys.stderr)
        sys.exit(1)
