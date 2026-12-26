#!/usr/bin/env python3
"""Read one known synthetic test object via R2; never writes credentials to disk."""
import getpass
import hashlib
import re
import subprocess
import sys
import tempfile
from pathlib import Path

BUCKET = 'snr-synthetic-backups'
OBJECT = 'sample.dump.gpg'
ORIGINAL = Path('/private/tmp/snr-synthetic-backups/sample.dump.gpg')


def main():
    if not ORIGINAL.is_file():
        print('The local synthetic test archive is missing; no request was made.')
        return 1
    account = input('Cloudflare account ID (32 hexadecimal characters): ').strip()
    if not re.fullmatch(r'[0-9a-fA-F]{32}', account):
        print('Account ID format is invalid; no request was made.')
        return 1
    print('Paste each credential from your password manager. It will not appear as you type.')
    access = getpass.getpass('R2 Access Key ID: ').strip()
    secret = getpass.getpass('R2 Secret Access Key: ').strip()
    if not re.fullmatch(r'[A-Za-z0-9]{16,128}', access) or not re.fullmatch(r'[A-Za-z0-9/+=]{16,256}', secret):
        print('Credential format is invalid; no request was made.')
        return 1
    # curl receives its configuration on stdin, not via command arguments or a file.
    config = f'user = "{access}:{secret}"\naws-sigv4 = "aws:amz:auto:s3"\n'
    empty_hash = hashlib.sha256(b'').hexdigest()
    url = f'https://{account.lower()}.r2.cloudflarestorage.com/{BUCKET}/{OBJECT}'
    with tempfile.TemporaryDirectory(prefix='snr-r2-check-') as directory:
        target = Path(directory) / 'download.gpg'
        result = subprocess.run([
            'curl', '-q', '--config', '-', '--silent', '--show-error', '--fail',
            '--connect-timeout', '10', '--max-time', '30',
            '--header', f'x-amz-content-sha256: {empty_hash}',
            '--output', str(target), '--write-out', '%{http_code}', url,
        ], input=config, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode:
            print(f'R2 request failed (HTTP {result.stdout or "not received"}, curl exit {result.returncode}).')
            print('Check the account ID, credential values, expiry and bucket scope. No credentials were printed.')
            return 1
        if hashlib.sha256(target.read_bytes()).digest() != hashlib.sha256(ORIGINAL.read_bytes()).digest():
            print('The downloaded object differs from the local synthetic archive.')
            return 1
    print('Success: the scoped R2 credentials read the synthetic object, which matches the local archive.')
    print('This read-only check does not test upload permission, scheduling, retention or recovery safeguards.')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, subprocess.SubprocessError, KeyboardInterrupt):
        print('\nTest could not be completed; no credentials were printed.')
        sys.exit(1)
