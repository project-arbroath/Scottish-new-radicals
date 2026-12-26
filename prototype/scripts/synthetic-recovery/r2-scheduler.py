#!/usr/bin/env python3
"""Foreground local synthetic snapshots to one fixed R2 test bucket; not production."""
import argparse
from datetime import datetime, timedelta, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import synthetic_monitor

BUCKET = 'snr-synthetic-backups'
ROOT = 'scheduled-synthetic'
SCRIPT = Path(__file__).with_name('backup.sh')


def credentials():
    account = input('Cloudflare account ID (32 hexadecimal characters): ').strip()
    if not re.fullmatch(r'[0-9a-fA-F]{32}', account):
        raise ValueError('Invalid account ID')
    access = getpass.getpass('R2 Access Key ID (hidden): ').strip()
    secret = getpass.getpass('R2 Secret Access Key (hidden): ').strip()
    if not re.fullmatch(r'[A-Za-z0-9]{16,128}', access) or not re.fullmatch(r'[A-Za-z0-9/+=]{16,256}', secret):
        raise ValueError('Invalid credential format')
    return account.lower(), f'user = "{access}:{secret}"\naws-sigv4 = "aws:amz:auto:s3"\n'


class R2:
    def __init__(self, account, config):
        self.account, self.config = account, config

    def request(self, key, target, source=None):
        if not re.fullmatch(r'scheduled-synthetic/(?:(?:hourly|daily)-\d{8}T\d{6}Z\.dump\.gpg|complete-\d{8}T\d{6}Z\.json)', key):
            raise ValueError('Invalid synthetic snapshot object name')
        url = f'https://{self.account}.r2.cloudflarestorage.com/{BUCKET}/{key}'
        body_hash = hashlib.sha256(source.read_bytes() if source else b'').hexdigest()
        args = ['curl', '-q', '--config', '-', '--silent', '--show-error', '--fail',
                '--connect-timeout', '10', '--max-time', '60', '--header', f'x-amz-content-sha256: {body_hash}',
                '--output', str(target), '--write-out', '%{http_code}']
        if source:
            args += ['--header', 'If-None-Match: *', '--upload-file', str(source)]
        result = subprocess.run([*args, url], input=self.config, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        return result.returncode, result.stdout

    def put_verified(self, source, key):
        with tempfile.TemporaryDirectory(prefix='snr-r2-verify-') as folder:
            directory = Path(folder)
            status, http = self.request(key, directory / 'put-response', source)
            # A timeout or HTTP conflict can mean an earlier PUT succeeded. Only
            # accept it after reading the object and comparing the exact bytes.
            if status and http not in ('412', '409', '000'):
                raise RuntimeError(f'Synthetic R2 upload failed (HTTP {http}, curl {status})')
            status, http = self.request(key, directory / 'readback')
            if status:
                raise RuntimeError(f'Synthetic R2 readback failed (HTTP {http}, curl {status})')
            if hashlib.sha256((directory / 'readback').read_bytes()).digest() != hashlib.sha256(source.read_bytes()).digest():
                raise RuntimeError('Synthetic R2 readback differs from the encrypted snapshot')


def run_once(r2, snapshot_dir, now=None):
    now = now or datetime.now(timezone.utc)
    stamp = now.strftime('%Y%m%dT%H%M%SZ')
    hourly = snapshot_dir / f'hourly-{stamp}.dump.gpg'
    # Store a daily point for each run. Retention selection may later keep one
    # per day, but no remote object is deleted by this synthetic experiment.
    daily = f'daily-{stamp}.dump.gpg'
    env = dict(os.environ, SYNTHETIC_BACKUP_FILE=str(hourly))
    result = subprocess.run(['bash', str(SCRIPT)], env=env, check=False)
    if result.returncode:
        raise RuntimeError(f'Synthetic snapshot creation failed (exit {result.returncode})')
    r2.put_verified(hourly, f'{ROOT}/{hourly.name}')
    r2.put_verified(hourly, f'{ROOT}/{daily}')
    # Publish the completion marker last. It records only synthetic filenames
    # and a digest of encrypted bytes; no credentials or declaration data.
    completion = {'version': 1, 'timestamp': stamp, 'hourly': hourly.name, 'daily': daily,
                  'sha256': hashlib.sha256(hourly.read_bytes()).hexdigest()}
    with tempfile.TemporaryDirectory(prefix='snr-complete-') as folder:
        marker = Path(folder) / 'complete.json'
        marker.write_text(json.dumps(completion, separators=(',', ':')), encoding='utf-8')
        r2.put_verified(marker, f'{ROOT}/complete-{stamp}.json')
    print('Synthetic hourly and daily objects uploaded and matched by readback.', flush=True)
    print('Not yet a recoverability test; no retention or independent alert is configured.', flush=True)


def supervised_run(r2, snapshot_dir, monitor_dir):
    try:
        run_once(r2, snapshot_dir)
        synthetic_monitor.record(monitor_dir, 'success')
        return True
    except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as exc:
        try:
            synthetic_monitor.record(monitor_dir, 'failure')
        except (OSError, ValueError):
            print('FAILED: local synthetic heartbeat could not be recorded.', file=sys.stderr, flush=True)
        print(f'FAILED: {exc}', file=sys.stderr, flush=True)
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--once', action='store_true')
    group.add_argument('--loop', action='store_true')
    args = parser.parse_args()
    path = Path(os.environ.get('SYNTHETIC_SNAPSHOT_DIR', ''))
    if not path.is_absolute() or not (str(path).startswith('/private/tmp/') or str(path).startswith('/tmp/')):
        raise ValueError('Set SYNTHETIC_SNAPSHOT_DIR to a dedicated local temporary path')
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    account, config = credentials()
    r2 = R2(account, config)
    monitor_dir = path.parent / f'{path.name}-heartbeat'
    while True:
        success = supervised_run(r2, path, monitor_dir)
        if args.once:
            return 0 if success else 1
        now = datetime.now(timezone.utc)
        boundary = now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
        time.sleep((boundary - now).total_seconds())


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, OSError, EOFError, KeyboardInterrupt) as exc:
        print(f'\nSynthetic test stopped: {exc}', file=sys.stderr)
        sys.exit(1)
