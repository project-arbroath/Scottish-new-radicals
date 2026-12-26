#!/usr/bin/env python3
"""Synthetic R2 conditional upload and readback; never writes credentials to disk."""
import getpass
import hashlib
import re
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

BUCKET = 'snr-synthetic-backups'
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
    config = f'user = "{access}:{secret}"\naws-sigv4 = "aws:amz:auto:s3"\n'
    content = ORIGINAL.read_bytes()
    key = f'synthetic-api-test-{uuid.uuid4().hex}.dump.gpg'
    url = f'https://{account.lower()}.r2.cloudflarestorage.com/{BUCKET}/{key}'

    def call(args):
        result = subprocess.run(['curl', '-q', '--config', '-', '--silent', '--show-error', '--fail',
            '--connect-timeout', '10', '--max-time', '30', *args, '--write-out', '%{http_code}', url],
            input=config, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode:
            print(f'R2 request failed (HTTP {result.stdout or "not received"}, curl exit {result.returncode}).')
            return False
        return True

    print('Uploading a new, uniquely named synthetic object.')
    with tempfile.TemporaryDirectory(prefix='snr-r2-write-') as directory:
        target = Path(directory) / 'download.gpg'
        response = Path(directory) / 'response'
        if not call(['--header', f'x-amz-content-sha256: {hashlib.sha256(content).hexdigest()}',
                     '--header', 'If-None-Match: *', '--upload-file', str(ORIGINAL), '--output', str(response)]):
            print(f'Upload result may be uncertain. If present, the test object is {key}.')
            return 1
        if not call(['--header', f'x-amz-content-sha256: {hashlib.sha256(b"").hexdigest()}', '--output', str(target)]):
            print(f'The test object remains in the bucket: {key}')
            return 1
        if hashlib.sha256(target.read_bytes()).digest() != hashlib.sha256(content).digest():
            print(f'Readback differs. The test object remains in the bucket: {key}')
            return 1
    print('Success: the synthetic upload was read back and matches the original.')
    print(f'The synthetic test object remains in the bucket: {key}')
    print('This does not test scheduling, retention, recovery, or permission restrictions on other buckets.')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, subprocess.SubprocessError, KeyboardInterrupt):
        print('\nTest could not be completed; no credentials were printed.')
        sys.exit(1)
