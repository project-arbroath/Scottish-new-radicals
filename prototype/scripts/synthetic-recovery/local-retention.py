#!/usr/bin/env python3
"""Delete expired local synthetic snapshots only after checking all keepers.

This experiment never accesses R2 and cannot decide if withdrawal evidence is complete.
"""
import argparse
from datetime import datetime, timezone, timedelta
import importlib.util
from pathlib import Path
import subprocess
import sys

spec = importlib.util.spec_from_file_location('retention_plan', Path(__file__).with_name('retention-plan.py'))
retention = importlib.util.module_from_spec(spec)
spec.loader.exec_module(retention)


def archive_is_readable(path):
    # The offline test private key belongs only to the synthetic recovery drill.
    with subprocess.Popen(['gpg', '--batch', '--decrypt', str(path)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as decrypt:
        with subprocess.Popen(['pg_restore', '--list'], stdin=decrypt.stdout, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as inspect:
            decrypt.stdout.close()
            try:
                inspect_status = inspect.wait(timeout=30)
                decrypt_status = decrypt.wait(timeout=30)
            except subprocess.TimeoutExpired:
                decrypt.kill()
                inspect.kill()
                decrypt.wait()
                inspect.wait()
                return False
    return inspect_status == 0 and decrypt_status == 0


def prune(directory, *, verify=archive_is_readable, now=None):
    now = now or datetime.now(timezone.utc)
    directory = Path(directory)
    # Limit this destructive test to a clearly named temporary directory.
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError('Synthetic retention directory must be an existing non-symlink directory')
    resolved = directory.resolve()
    if resolved.parent != Path('/private/tmp') or not resolved.name.startswith('snr-retention-synthetic-'):
        raise ValueError('Refusing to prune outside a dedicated synthetic test directory')
    lock = resolved / '.retention-lock'
    try:
        lock.mkdir(mode=0o700)
    except FileExistsError as exc:
        raise ValueError('Retention is running or requires lock inspection') from exc
    try:
        entries = [p for p in resolved.iterdir() if p != lock]
        if any(p.is_symlink() or not p.is_file() for p in entries):
            raise ValueError('Unexpected non-file or symlink in inventory')
        keep, candidates = retention.plan([p.name for p in entries])
        for name in keep + candidates:
            stamp = datetime.strptime(name.split('-')[1].split('.')[0], '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc)
            if stamp > now + timedelta(minutes=5):
                raise ValueError('Future snapshot in inventory')
        if candidates and len(keep) < 2:
            raise ValueError('Fewer than two recovery points available')
        before = {p.name: (p.stat().st_ino, p.stat().st_size, p.stat().st_mtime_ns) for p in entries}
        for name in keep:
            if before[name][1] == 0 or not verify(resolved / name):
                raise ValueError(f'Keeper failed recovery verification: {name}')
        # Ensure the complete observed inventory is unchanged after verification.
        after_entries = [p for p in resolved.iterdir() if p != lock]
        if any(p.is_symlink() or not p.is_file() for p in after_entries):
            raise ValueError('Inventory changed during verification')
        after = {p.name: (p.stat().st_ino, p.stat().st_size, p.stat().st_mtime_ns) for p in after_entries}
        if before != after:
            raise ValueError('Inventory changed during verification')
        for name in candidates:
            (resolved / name).unlink()
        return keep, candidates
    finally:
        lock.rmdir()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--apply-synthetic-only', action='store_true', required=True)
    args = parser.parse_args()
    try:
        keep, removed = prune(args.directory)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        print(f'Synthetic retention stopped: {exc}', file=sys.stderr)
        return 1
    print(f'Local synthetic retention kept {len(keep)} and removed {len(removed)} expired files.')
    print('No remote objects were changed; recovery and journal completeness remain unproven.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
