#!/usr/bin/env python3
"""Foreground scheduler for local synthetic experiments, not production."""
import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
import sys
import time

JOB = Path(__file__).with_name('snapshot-run.sh')


def seconds_to_next_hour(now):
    boundary = now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    return (boundary - now).total_seconds()


def run_once():
    return subprocess.run(['bash', str(JOB)], check=False).returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--once', action='store_true', help='Run one synthetic snapshot now')
    group.add_argument('--loop', action='store_true', help='Run now and at UTC hour boundaries while this process is running')
    args = parser.parse_args()
    status = run_once()
    if args.once:
        return status
    while True:
        if status:
            print('Synthetic snapshot job failed; an external monitor must alert an operator.', file=sys.stderr, flush=True)
        time.sleep(seconds_to_next_hour(datetime.now(timezone.utc)))
        status = run_once()


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print('\nSynthetic scheduler stopped.')
