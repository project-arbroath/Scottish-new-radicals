#!/usr/bin/env python3
"""Test a single fabricated number marker in the locked synthetic R2 bucket."""
import getpass
import hashlib
import re
import secrets
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path


def main():
    account = input('Cloudflare account ID (32 hexadecimal characters): ').strip().lower()
    if not re.fullmatch(r'[0-9a-f]{32}', account):
        print('Invalid account ID; no request made.')
        return 1
    access = getpass.getpass('NUMBER bucket Access Key ID (hidden): ').strip()
    secret = getpass.getpass('NUMBER bucket Secret Access Key (hidden): ').strip()
    if not re.fullmatch(r'[A-Za-z0-9]{16,128}', access) or not re.fullmatch(r'[A-Za-z0-9/+=]{16,256}', secret):
        print('Invalid credential format; no request made.')
        return 1
    config = f'user = "{access}:{secret}"\naws-sigv4 = "aws:amz:auto:s3"\n'
    number = f'{secrets.randbelow(10**12):012d}'
    url = f'https://{account}.r2.cloudflarestorage.com/snr-synthetic-numbers/{number}'
    empty_digest = hashlib.sha256(b'').hexdigest()
    with tempfile.TemporaryDirectory(prefix='snr-lock-test-') as folder:
        directory = Path(folder)
        source = directory / 'empty'
        source.write_bytes(b'')

        def request(method, *, conditional=False):
            output = directory / 'response'
            args = ['curl', '-q', '--config', '-', '--silent', '--show-error', '--connect-timeout', '10',
                    '--max-time', '30', '--header', f'x-amz-content-sha256: {empty_digest}',
                    '--output', str(output), '--write-out', '%{http_code}']
            if method == 'PUT':
                args += ['--upload-file', str(source)]
                if conditional:
                    args += ['--header', 'If-None-Match: *']
            elif method == 'DELETE':
                args += ['--request', 'DELETE']
            elif method != 'GET':
                raise ValueError('Invalid synthetic test method')
            response = subprocess.run([*args, url], input=config, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if response.returncode:
                raise RuntimeError(f'Network request failed (curl {response.returncode}); result is uncertain')
            data = output.read_bytes()
            error_code = ''
            if data and response.stdout not in ('200', '201', '204'):
                try:
                    error_code = ET.fromstring(data).findtext('Code') or ''
                except ET.ParseError:
                    pass
            return response.stdout, error_code, data

        status, _, _ = request('PUT', conditional=True)
        if status not in ('200', '201'):
            raise RuntimeError(f'Could not create the fabricated marker (HTTP {status}); no retry attempted')
        status, code, _ = request('PUT')
        if status != '409' or code != 'ObjectLockedByBucketPolicy':
            raise RuntimeError(f'Overwrite was not confirmed blocked by the lock (HTTP {status}, code {code or "unavailable"})')
        status, code, _ = request('DELETE')
        if status != '409' or code != 'ObjectLockedByBucketPolicy':
            raise RuntimeError(f'Deletion was not confirmed blocked by the lock (HTTP {status}, code {code or "unavailable"})')
        status, _, data = request('GET')
        if status != '200' or data != b'':
            raise RuntimeError(f'Fabricated marker could not be read back (HTTP {status})')
    print('Synthetic number marker created; the lock blocked overwrite and deletion; readback passed.')
    print('The fabricated marker remains in the test bucket under the indefinite lock.')
    print('This does not establish register completeness or safe disaster recovery.')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError, EOFError, KeyboardInterrupt) as exc:
        print(f'\nSynthetic lock test stopped: {exc}', file=sys.stderr)
        sys.exit(1)
