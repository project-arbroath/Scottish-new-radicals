#!/usr/bin/env python3
"""Interactive synthetic exporter. Credentials are sent to the child through stdin."""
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
    access = getpass.getpass('R2 Access Key ID (hidden): ').strip()
    secret = getpass.getpass('R2 Secret Access Key (hidden): ').strip()
    if not re.fullmatch(r'[A-Za-z0-9]{16,128}', access) or not re.fullmatch(r'[A-Za-z0-9/+=]{16,256}', secret):
        print('Invalid credential format; no request made.')
        return 1
    runner = Path(__file__).with_name('run-withdrawal-export.cjs')
    payload = json.dumps({'account': account, 'accessKey': access, 'secretKey': secret})
    return subprocess.run(['node', str(runner)], input=payload, text=True, check=False).returncode


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, EOFError, KeyboardInterrupt):
        print('\nSynthetic exporter stopped; no credentials were printed.')
        sys.exit(1)
