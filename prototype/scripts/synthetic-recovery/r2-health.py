#!/usr/bin/env python3
"""Independent read-only synthetic R2 health check; sends no notification."""
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import urlencode
import xml.etree.ElementTree as ET

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('r2scheduler', HERE / 'r2-scheduler.py')
scheduler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scheduler)
PATTERN = re.compile(r'^scheduled-synthetic/complete-(\d{8}T\d{6}Z)\.json$')


class RemoteInventory:
    def __init__(self, account, config):
        self.account, self.config = account, config
        self.objects = scheduler.R2(account, config)

    def list_markers(self):
        marker_keys, continuation = [], None
        with tempfile.TemporaryDirectory(prefix='snr-health-list-') as folder:
            response = Path(folder) / 'list.xml'
            for _ in range(100):
                params = {'list-type': '2', 'prefix': 'scheduled-synthetic/complete-', 'max-keys': '1000'}
                if continuation:
                    params['continuation-token'] = continuation
                url = f'https://{self.account}.r2.cloudflarestorage.com/{scheduler.BUCKET}/?{urlencode(params)}'
                digest = hashlib.sha256(b'').hexdigest()
                result = subprocess.run(['curl', '-q', '--config', '-', '--silent', '--show-error', '--fail',
                    '--connect-timeout', '10', '--max-time', '60', '--header', f'x-amz-content-sha256: {digest}',
                    '--output', str(response), '--write-out', '%{http_code}', url], input=self.config, text=True,
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                if result.returncode:
                    raise RuntimeError(f'Synthetic R2 inventory unavailable (HTTP {result.stdout or "not received"})')
                try:
                    root = ET.fromstring(response.read_bytes())
                    namespace = {'s': 'http://s3.amazonaws.com/doc/2006-03-01/'}
                    marker_keys.extend(node.text or '' for node in root.findall('s:Contents/s:Key', namespace))
                    truncated = root.findtext('s:IsTruncated', namespaces=namespace)
                    next_token = root.findtext('s:NextContinuationToken', namespaces=namespace)
                except (ET.ParseError, OSError) as exc:
                    raise RuntimeError('Invalid synthetic R2 inventory') from exc
                if truncated not in ('true', 'false'):
                    raise RuntimeError('Incomplete synthetic R2 inventory')
                if truncated == 'false':
                    return marker_keys
                if not next_token or next_token == continuation:
                    raise RuntimeError('Incomplete synthetic R2 inventory')
                continuation = next_token
        raise RuntimeError('Synthetic R2 inventory exceeded the safe page limit')

    def fetch(self, key):
        with tempfile.TemporaryDirectory(prefix='snr-health-fetch-') as folder:
            target = Path(folder) / 'object'
            status, http = self.objects.request(key, target)
            if status:
                raise RuntimeError(f'Synthetic R2 object unavailable (HTTP {http})')
            limit = 65536 if key.endswith('.json') else 100 * 1024 * 1024
            if target.stat().st_size > limit:
                raise RuntimeError('Synthetic R2 object exceeds the test size limit')
            return target.read_bytes()


def check(inventory, now=None):
    now = now or datetime.now(timezone.utc)
    keys = inventory.list_markers()
    parsed = []
    for key in keys:
        match = PATTERN.fullmatch(key)
        if not match:
            raise RuntimeError('Unexpected completion marker in synthetic inventory')
        try:
            stamp = datetime.strptime(match.group(1), '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc)
        except ValueError as exc:
            raise RuntimeError('Invalid synthetic completion timestamp') from exc
        if stamp > now + timedelta(minutes=5):
            raise RuntimeError('Synthetic completion timestamp is in the future')
        parsed.append((stamp, key, match.group(1)))
    if not parsed:
        raise RuntimeError('No completed synthetic R2 backup found')
    stamp, key, formatted = max(parsed)
    if now - stamp > timedelta(minutes=90):
        raise RuntimeError('Latest completed synthetic R2 backup is more than 90 minutes old')
    try:
        marker = json.loads(inventory.fetch(key))
    except (ValueError, UnicodeError) as exc:
        raise RuntimeError('Invalid synthetic completion marker') from exc
    expected_names = (f'hourly-{formatted}.dump.gpg', f'daily-{formatted}.dump.gpg')
    if not isinstance(marker, dict) or set(marker) != {'version', 'timestamp', 'hourly', 'daily', 'sha256'} or marker['version'] != 1 or marker['timestamp'] != formatted or (marker['hourly'], marker['daily']) != expected_names or not isinstance(marker['sha256'], str) or not re.fullmatch(r'[0-9a-f]{64}', marker['sha256']):
        raise RuntimeError('Invalid synthetic completion marker')
    for filename in expected_names:
        data = inventory.fetch(f'scheduled-synthetic/{filename}')
        if not data or hashlib.sha256(data).hexdigest() != marker['sha256']:
            raise RuntimeError('Synthetic R2 snapshot failed integrity check')
    return 'Recent synthetic hourly and daily R2 objects match their completion record.'


def main():
    account, config = scheduler.credentials()
    try:
        print(check(RemoteInventory(account, config)))
        print('Decryptability, withdrawal completeness and alert delivery are not established.')
        return 0
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f'SYNTHETIC BACKUP ALERT: {exc}', file=sys.stderr)
        print('This command does not send notifications; an independent scheduler and alert delivery are required.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, EOFError, KeyboardInterrupt):
        print('\nSynthetic monitor stopped; no credentials were printed.', file=sys.stderr)
        sys.exit(1)
