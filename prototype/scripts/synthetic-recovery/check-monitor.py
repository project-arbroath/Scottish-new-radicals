#!/usr/bin/env python3
"""Read a local synthetic heartbeat. Does not send notifications."""
import argparse
from pathlib import Path
import sys
from synthetic_monitor import check

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('directory', type=Path)
args = parser.parse_args()
status = check(args.directory)
print(f'Synthetic backup heartbeat: {status}. No external notification was sent.')
sys.exit(0 if status == 'ok' else 1)
