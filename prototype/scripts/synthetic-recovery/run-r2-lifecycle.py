#!/usr/bin/env python3
"""Interactive synthetic lifecycle test; credentials reach its child via stdin only."""
import getpass
import json
from pathlib import Path
import re
import subprocess
import sys


def main():
    account = input('Cloudflare account ID (32 hexadecimal characters): ').strip().lower()
    if not re.fullmatch(r'[0-9a-f]{32}', account):
        print('Invalid account ID; no request made.')
        return 1
    print('Enter the separate NUMBER bucket test credentials (hidden):')
    number_access = getpass.getpass('Number Access Key ID: ').strip()
    number_secret = getpass.getpass('Number Secret Access Key: ').strip()
    print('Enter the separate BACKUP bucket test credentials (hidden):')
    backup_access = getpass.getpass('Backup Access Key ID: ').strip()
    backup_secret = getpass.getpass('Backup Secret Access Key: ').strip()
    for access, secret in [(number_access, number_secret), (backup_access, backup_secret)]:
        if not re.fullmatch(r'[A-Za-z0-9]{16,128}', access) or not re.fullmatch(r'[A-Za-z0-9/+=]{16,256}', secret):
            print('Invalid credential format; no request made.')
            return 1
    runner = Path(__file__).with_name('run-r2-lifecycle.cjs')
    payload = json.dumps({'account': account, 'numberAccessKey': number_access, 'numberSecretKey': number_secret,
                          'backupAccessKey': backup_access, 'backupSecretKey': backup_secret})
    return subprocess.run(['node', str(runner)], input=payload, text=True, check=False).returncode


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, EOFError, KeyboardInterrupt):
        print('\nSynthetic test stopped; no credentials were printed.')
        sys.exit(1)
