#!/usr/bin/env python3
"""Exercise create-once R2 markers with fabricated data only; not a production journal."""
import argparse
import getpass
import hashlib
import re
import secrets
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

BUCKET = 'snr-synthetic-backups'


class R2SyntheticLedger:
    def __init__(self, account, config):
        if not re.fullmatch(r'[0-9a-f]{32}', account):
            raise ValueError('Invalid account ID')
        self.account, self.config = account, config

    def put_once(self, kind, identity):
        if kind == 'number':
            if not re.fullmatch(r'\d{12}', identity):
                raise ValueError('Invalid synthetic number')
            key = f'ledger-synthetic/numbers/{identity}'
        elif kind == 'withdrawal':
            if not re.fullmatch(r'[0-9a-f]{32}', identity):
                raise ValueError('Invalid synthetic withdrawal marker')
            key = f'ledger-synthetic/withdrawals/{identity}'
        else:
            raise ValueError('Invalid synthetic marker kind')
        # Empty marker: no name, email, record contents, or declaration status.
        with tempfile.TemporaryDirectory(prefix='snr-ledger-test-') as folder:
            source, response = Path(folder) / 'empty', Path(folder) / 'response'
            source.write_bytes(b'')
            url = f'https://{self.account}.r2.cloudflarestorage.com/{BUCKET}/{key}'
            result = subprocess.run(['curl', '-q', '--config', '-', '--silent', '--show-error', '--fail',
                '--connect-timeout', '10', '--max-time', '30',
                '--header', f'x-amz-content-sha256: {hashlib.sha256(b"").hexdigest()}',
                '--header', 'If-None-Match: *', '--upload-file', str(source), '--output', str(response),
                '--write-out', '%{http_code}', url], input=self.config, text=True,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode == 0 and result.stdout in ('200', '201'):
            return 'created'
        if result.stdout == '412':
            return 'exists'
        # A timeout or any other error can mean a write happened; burn the
        # candidate and stop. Do not classify an ambiguous result as a collision.
        raise RuntimeError(f'Synthetic R2 write uncertain (HTTP {result.stdout or "not received"}, curl {result.returncode})')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--demo', action='store_true', required=True, help='create only randomly generated synthetic markers')
    parser.parse_args()
    account = input('Cloudflare account ID (32 hexadecimal characters): ').strip().lower()
    access = getpass.getpass('R2 Access Key ID (hidden): ').strip()
    secret = getpass.getpass('R2 Secret Access Key (hidden): ').strip()
    if not re.fullmatch(r'[A-Za-z0-9]{16,128}', access) or not re.fullmatch(r'[A-Za-z0-9/+=]{16,256}', secret):
        raise ValueError('Invalid credential format')
    ledger = R2SyntheticLedger(account, f'user = "{access}:{secret}"\naws-sigv4 = "aws:amz:auto:s3"\n')
    number = f'{secrets.randbelow(10**12):012d}'
    if ledger.put_once('number', number) != 'created':
        raise RuntimeError('Generated synthetic number already exists; no retry was attempted')
    if ledger.put_once('number', number) != 'exists':
        raise RuntimeError('Duplicate synthetic reservation was unexpectedly accepted')
    withdrawal = uuid.uuid4().hex
    if ledger.put_once('withdrawal', withdrawal) != 'created':
        raise RuntimeError('Synthetic withdrawal marker unexpectedly already exists')
    if ledger.put_once('withdrawal', withdrawal) != 'exists':
        raise RuntimeError('Duplicate synthetic withdrawal marker was unexpectedly accepted')
    print('Synthetic create-once reservation and withdrawal-marker checks passed.')
    print('Markers remain in the synthetic test bucket. They contain no identifying data.')
    print('Not a durable number register or complete withdrawal reconciliation; restore remains blocked.')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError, EOFError, KeyboardInterrupt) as exc:
        print(f'\nSynthetic ledger check stopped: {exc}', file=sys.stderr)
        sys.exit(1)
