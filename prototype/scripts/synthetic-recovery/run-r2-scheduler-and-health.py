#!/usr/bin/env python3
"""Run one synthetic R2 snapshot and a separate read-only health check."""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).parent

def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded

scheduler = module('r2scheduler', 'r2-scheduler.py')
health = module('r2health', 'r2-health.py')


def main():
    path = Path('/private/tmp/snr-r2-scheduled')
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.environ.update(GNUPGHOME='/private/tmp/snr-synthetic-gpg',
                      SYNTHETIC_DATABASE_URL='postgresql://localhost:55440/safeguards_synthetic_test',
                      SYNTHETIC_GPG_RECIPIENT='85106B6009A2ACA843B99EA39393C83DE963786F')
    account, config = scheduler.credentials()
    if not scheduler.supervised_run(scheduler.R2(account, config), path, path.parent / (path.name + '-heartbeat')):
        print('Synthetic backup job failed; monitor was not run.')
        return 1
    try:
        print(health.check(health.RemoteInventory(account, config)))
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f'SYNTHETIC BACKUP ALERT: {exc}', file=sys.stderr)
        return 1
    print('Synthetic scheduler and read-only R2 health check passed.')
    print('No independent notification service, automated retention or production recovery is active.')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, OSError, EOFError, KeyboardInterrupt):
        print('\nSynthetic test stopped; no credentials were printed.', file=sys.stderr)
        sys.exit(1)
