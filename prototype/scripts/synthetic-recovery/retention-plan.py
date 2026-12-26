#!/usr/bin/env python3
"""Report synthetic snapshot retention candidates. Never deletes files."""
import argparse
from datetime import datetime, timezone
from pathlib import Path
import re

PATTERN = re.compile(r'^(hourly|daily)-(\d{8}T\d{6}Z)\.dump\.gpg$')


def plan(names):
    groups = {'hourly': [], 'daily': []}
    for name in names:
        match = PATTERN.fullmatch(name)
        if not match:
            raise ValueError(f'Unexpected filename: {name}')
        try:
            stamp = datetime.strptime(match.group(2), '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc)
        except ValueError as exc:
            raise ValueError(f'Invalid snapshot timestamp: {name}') from exc
        groups[match.group(1)].append((stamp, name))
    keep, candidates = [], []
    hourly = sorted(groups['hourly'], reverse=True)
    keep.extend(name for _, name in hourly[:24])
    candidates.extend(name for _, name in hourly[24:])
    dates = set()
    for stamp, name in sorted(groups['daily'], reverse=True):
        if stamp.date() not in dates and len(dates) < 7:
            dates.add(stamp.date())
            keep.append(name)
        else:
            candidates.append(name)
    return sorted(keep), sorted(candidates)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path, help='Local directory of synthetic snapshots')
    args = parser.parse_args()
    if not args.directory.is_dir():
        parser.error('Not a directory')
    entries = list(args.directory.iterdir())
    if any(not p.is_file() or p.is_symlink() for p in entries):
        parser.error('Refusing a directory containing non-files or symlinks')
    try:
        keep, candidates = plan([p.name for p in entries])
    except ValueError as exc:
        parser.error(str(exc))
    print(f'Keep: {len(keep)}; potential expiry candidates: {len(candidates)}')
    for name in candidates:
        print(name)
    print('DRY RUN ONLY: no files were deleted. Reconciliation and verified inventory are required before expiry.')


if __name__ == '__main__':
    main()
