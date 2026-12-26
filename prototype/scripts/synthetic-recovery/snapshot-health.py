#!/usr/bin/env python3
"""Local synthetic snapshot-age check; not an independent monitoring service."""
import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import sys

PATTERN = re.compile(r'^hourly-(\d{8}T\d{6}Z)\.dump\.gpg$')


def check(directory, now):
    snapshots = []
    for path in directory.iterdir():
        match = PATTERN.fullmatch(path.name)
        if match is None:
            continue
        if path.is_symlink() or not path.is_file() or path.stat().st_size == 0:
            return False, 'A synthetic snapshot is empty or not a regular file.'
        try:
            stamp = datetime.strptime(match.group(1), '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc)
        except ValueError:
            return False, 'A synthetic snapshot has an invalid timestamp.'
        if stamp > now + timedelta(minutes=5):
            return False, 'A synthetic snapshot has a future timestamp.'
        snapshots.append(stamp)
    if not snapshots:
        return False, 'No hourly synthetic snapshot found.'
    if now - max(snapshots) > timedelta(minutes=90):
        return False, 'Latest hourly synthetic snapshot is more than 90 minutes old.'
    return True, 'A recent nonempty hourly synthetic snapshot exists; integrity and remote storage are not verified.'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    try:
        ok, message = check(args.directory, datetime.now(timezone.utc))
    except OSError:
        ok, message = False, 'Synthetic snapshot directory cannot be read.'
    print(message)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
