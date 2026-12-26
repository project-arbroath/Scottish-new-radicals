#!/usr/bin/env python3
"""One unattended, read-only synthetic R2 monitor check; sends no notifications."""
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import sys
import synthetic_healthchecks

spec = importlib.util.spec_from_file_location('r2health', Path(__file__).with_name('r2-health.py'))
health = importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)


def main():
    account = os.environ.pop('SYNTHETIC_R2_ACCOUNT_ID', '').strip().lower()
    access = os.environ.pop('SYNTHETIC_R2_ACCESS_KEY', '').strip()
    secret = os.environ.pop('SYNTHETIC_R2_SECRET_KEY', '').strip()
    check_id = os.environ.pop('SYNTHETIC_HEALTHCHECK_UUID', '').strip().lower()
    if os.environ.get('SYNTHETIC_MONITOR_OPT_IN') != 'yes':
        print('Synthetic monitor opt-in missing; no request made.', file=sys.stderr)
        return 1
    if not re.fullmatch(r'[0-9a-f]{32}', account) or not re.fullmatch(r'[A-Za-z0-9]{16,128}', access) or not re.fullmatch(r'[A-Za-z0-9/+=]{16,256}', secret):
        print('Synthetic monitor credentials missing or invalid; no request made.', file=sys.stderr)
        return 1
    if not synthetic_healthchecks.UUID.fullmatch(check_id):
        print('Synthetic independent heartbeat is not configured; no request made.', file=sys.stderr)
        return 1
    config = f'user = "{access}:{secret}"\naws-sigv4 = "aws:amz:auto:s3"\n'
    try:
        print(health.check(health.RemoteInventory(account, config)))
        success = True
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f'SYNTHETIC BACKUP ALERT: {exc}', file=sys.stderr)
        success = False
    try:
        synthetic_healthchecks.signal(check_id, failed=not success)
    except (ValueError, RuntimeError):
        print('Synthetic heartbeat delivery failed; the independent monitor must alert on its absence.', file=sys.stderr)
        return 1
    return 0 if success else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError) as exc:
        print(f'Synthetic monitor stopped: {exc}', file=sys.stderr)
        sys.exit(1)
