#!/usr/bin/env python3
"""Read-only R2 synthetic retention planner. This script never deletes objects."""
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys
import tempfile

HERE = Path(__file__).parent

def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded

health = module('r2health', 'r2-health.py')
local = module('localretention', 'local-retention.py')
PATTERN = re.compile(r'^scheduled-synthetic/complete-(\d{8}T\d{6}Z)\.json$')


def plan(inventory, verify_archive, now=None):
    now = now or datetime.now(timezone.utc)
    markers = inventory.list_markers()
    if len(markers) != len(set(markers)):
        raise RuntimeError('Duplicate synthetic inventory entries')
    points = []
    for key in markers:
        match = PATTERN.fullmatch(key)
        if not match:
            raise RuntimeError('Unexpected synthetic completion marker')
        try:
            stamp = datetime.strptime(match.group(1), '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc)
        except ValueError as exc:
            raise RuntimeError('Invalid synthetic completion marker timestamp') from exc
        if stamp > now + timedelta(minutes=5):
            raise RuntimeError('Synthetic completion marker is in the future')
        points.append((stamp, key, match.group(1)))
    points.sort(reverse=True)
    dates = {stamp.date() for stamp, _, _ in points}
    if len(points) < 24 or len(dates) < 7:
        return {'status': 'insufficient_coverage', 'keep': [], 'candidates': []}
    keep = {stamp for stamp, _, _ in points[:24]}
    selected_days = set()
    for stamp, _, _ in points:
        if stamp.date() not in selected_days and len(selected_days) < 7:
            selected_days.add(stamp.date())
            keep.add(stamp)
    keep_points = [(stamp, key, formatted) for stamp, key, formatted in points if stamp in keep]
    candidates = []
    for stamp, key, formatted in points:
        if stamp not in keep:
            candidates.extend([key, f'scheduled-synthetic/hourly-{formatted}.dump.gpg', f'scheduled-synthetic/daily-{formatted}.dump.gpg'])
    # Validate every retained marker and both encrypted copies; optionally inspect
    # archive readability using only the isolated synthetic recovery key.
    for _, key, formatted in keep_points:
        try:
            marker = json.loads(inventory.fetch(key))
        except (ValueError, UnicodeError) as exc:
            raise RuntimeError('Invalid retained synthetic completion marker') from exc
        names = (f'hourly-{formatted}.dump.gpg', f'daily-{formatted}.dump.gpg')
        if not isinstance(marker, dict) or set(marker) != {'version', 'timestamp', 'hourly', 'daily', 'sha256'} or marker['version'] != 1 or marker['timestamp'] != formatted or (marker['hourly'], marker['daily']) != names or not isinstance(marker['sha256'], str) or not re.fullmatch(r'[0-9a-f]{64}', marker['sha256']):
            raise RuntimeError('Invalid retained synthetic completion marker')
        for name in names:
            data = inventory.fetch(f'scheduled-synthetic/{name}')
            if not data or hashlib.sha256(data).hexdigest() != marker['sha256']:
                raise RuntimeError('Retained synthetic snapshot failed integrity check')
            if not verify_archive(data):
                raise RuntimeError('Retained synthetic snapshot failed recovery verification')
    return {'status': 'review_only', 'keep': [key for _, key, _ in keep_points], 'candidates': candidates}


def verify_local_archive(data):
    with tempfile.TemporaryDirectory(prefix='snr-retention-verify-', dir='/private/tmp') as folder:
        path = Path(folder) / 'synthetic.dump.gpg'
        path.write_bytes(data)
        return local.archive_is_readable(path)


def main():
    account, config = health.scheduler.credentials()
    try:
        result = plan(health.RemoteInventory(account, config), verify_local_archive)
        print(f"Synthetic retention plan: {result['status']}; {len(result['keep'])} retained pairs; {len(result['candidates'])} possible old objects.")
        print('No objects were deleted. Independent withdrawal completeness and recovery approval are required.')
        return 0
    except (OSError, RuntimeError) as exc:
        print(f'Synthetic retention plan stopped: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, EOFError, KeyboardInterrupt):
        print('\nSynthetic retention check stopped; no credentials were printed.', file=sys.stderr)
        sys.exit(1)
