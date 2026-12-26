#!/usr/bin/env python3
"""Interactive, synthetic-only backup and Healthchecks alert drill."""
import getpass
import os
from pathlib import Path
import subprocess
import sys

import synthetic_healthchecks

HERE = Path(__file__).resolve().parent

def main():
    print('Synthetic backup and email alert test. Input is hidden; do not paste secrets into chat.')
    # The macOS python.org distribution may have no configured CA file.
    # Use the locally installed certifi bundle without disabling TLS checks.
    try:
        import certifi
    except ImportError:
        print('Certificate bundle unavailable; install or configure trusted certificates before testing.', file=sys.stderr)
        return 1
    os.environ.setdefault('SSL_CERT_FILE', certifi.where())
    env = os.environ.copy()
    for variable, prompt in (
        ('SYNTHETIC_R2_ACCOUNT_ID', 'Cloudflare account ID: '),
        ('SYNTHETIC_R2_ACCESS_KEY', 'Synthetic BACKUP bucket access key ID: '),
        ('SYNTHETIC_R2_SECRET_KEY', 'Synthetic BACKUP bucket secret access key: '),
        ('SYNTHETIC_HEALTHCHECK_UUID', 'Healthchecks check UUID (last part of ping URL): '),
    ):
        env[variable] = getpass.getpass(prompt).strip()
    check = env['SYNTHETIC_HEALTHCHECK_UUID'].lower()
    env.update(SYNTHETIC_JOB_OPT_IN='yes', GNUPGHOME='/private/tmp/snr-synthetic-gpg',
               SYNTHETIC_DATABASE_URL='postgresql://localhost:55440/safeguards_synthetic_test',
               SYNTHETIC_GPG_RECIPIENT='85106B6009A2ACA843B99EA39393C83DE963786F',
               SYNTHETIC_SNAPSHOT_DIR='/private/tmp/snr-r2-scheduled')
    result = subprocess.run([sys.executable, str(HERE / 'r2-scheduled-job.py')], env=env)
    for key in ('SYNTHETIC_R2_ACCOUNT_ID', 'SYNTHETIC_R2_ACCESS_KEY', 'SYNTHETIC_R2_SECRET_KEY', 'SYNTHETIC_HEALTHCHECK_UUID'):
        env.pop(key, None)
    if result.returncode:
        print('Backup did not complete; stopping alert drill. No credentials were printed.')
        return 1
    print('Synthetic backup completed and success signal sent.')
    input('Press Return to send a simulated failure alert: ')
    synthetic_healthchecks.signal(check, failed=True)
    print('Simulated failure sent. Check your email for the alert.')
    input('After checking your email, press Return to restore the monitor to Up: ')
    synthetic_healthchecks.signal(check)
    print('Recovery signal sent. Report whether the failure email arrived. No hourly schedule was installed.')
    return 0

if __name__ == '__main__':
    try:
        sys.exit(main())
    except (EOFError, KeyboardInterrupt, OSError, ValueError, RuntimeError):
        print('\nTest stopped. Check monitor status; no credentials were printed.', file=sys.stderr)
        sys.exit(1)
