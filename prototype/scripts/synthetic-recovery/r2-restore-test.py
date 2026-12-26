#!/usr/bin/env python3
"""Isolated synthetic R2 download and fail-closed recovery test; never production."""
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('r2scheduler', HERE / 'r2-scheduler.py')
scheduler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scheduler)
RESTORE = HERE / 'restore-discard-uncertain.sh'
DATABASE = 'postgresql://localhost:55440/r2restore_synthetic_test'


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r'hourly-\d{8}T\d{6}Z\.dump\.gpg', sys.argv[1]):
        print('Expected one synthetic hourly snapshot filename.', file=sys.stderr)
        return 1
    account, config = scheduler.credentials()
    r2 = scheduler.R2(account, config)
    with tempfile.TemporaryDirectory(prefix='snr-r2-restore-', dir='/private/tmp') as folder:
        archive = Path(folder) / 'synthetic.dump.gpg'
        status, http = r2.request(f'scheduled-synthetic/{sys.argv[1]}', archive)
        if status:
            print(f'R2 download failed (HTTP {http or "not received"}, curl {status}).')
            return 1
        env = dict(os.environ, SYNTHETIC_RESTORE_DATABASE_URL=DATABASE, SYNTHETIC_BACKUP_FILE=str(archive))
        result = subprocess.run(['bash', str(RESTORE)], env=env, check=False)
        if result.returncode:
            print('Recovery test failed; the test database must stay isolated.')
            return 1
        sql = "SELECT (SELECT count(*) FROM declaration_private.declarations), (SELECT count(*) FROM declaration_private.card_credentials), (SELECT count(*) FROM declaration_private.reference_reservations)"
        result = subprocess.run(['psql', DATABASE, '-X', '-v', 'ON_ERROR_STOP=1', '-Atc', sql], text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode or not re.fullmatch(r'0\|0\|\d+\s*', result.stdout):
            print('Recovery verification failed; the test database must stay isolated.')
            return 1
        print('R2 synthetic restore test passed: no declarations or card credentials remain.')
        print('Number-register completeness is not established. Never enable this database.')
        return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, OSError, subprocess.SubprocessError, EOFError, KeyboardInterrupt) as exc:
        print(f'\nSynthetic restore test stopped: {exc}', file=sys.stderr)
        sys.exit(1)
