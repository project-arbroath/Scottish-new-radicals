"""Local synthetic scheduler heartbeat for an external monitor to inspect.

No notification is sent. A separate monitor is required to catch host failure.
"""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import tempfile

VALID = {'success', 'failure'}


def utc_stamp(now):
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError('UTC-aware time required')
    return now.astimezone(timezone.utc).isoformat()


def record(directory, outcome, now=None):
    if outcome not in VALID:
        raise ValueError('Invalid synthetic monitor outcome')
    directory = Path(directory)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    allowed_roots = {Path('/tmp').resolve(), Path('/private/tmp').resolve()}
    if directory.is_symlink() or not any(root in directory.resolve().parents for root in allowed_roots):
        raise ValueError('Synthetic monitor must remain in a local temporary directory')
    value = {'version': 1, 'outcome': outcome, 'at': utc_stamp(now or datetime.now(timezone.utc))}
    handle, path = tempfile.mkstemp(prefix='.heartbeat-', dir=directory)
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as stream:
            json.dump(value, stream, separators=(',', ':'))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(path, directory / 'heartbeat.json')
    finally:
        if os.path.exists(path): os.unlink(path)


def check(directory, now=None):
    now = now or datetime.now(timezone.utc)
    try:
        data = json.loads((Path(directory) / 'heartbeat.json').read_text(encoding='utf-8'))
        if set(data) != {'version', 'outcome', 'at'} or data['version'] != 1 or data['outcome'] not in VALID:
            return 'unknown'
        stamp = datetime.fromisoformat(data['at'])
        if stamp.tzinfo is None:
            return 'unknown'
        delta = now - stamp.astimezone(timezone.utc)
        if delta < -timedelta(minutes=5):
            return 'unknown'
        if delta > timedelta(minutes=90):
            return 'missed'
        return 'ok' if data['outcome'] == 'success' else 'failed'
    except (OSError, ValueError, TypeError, KeyError, json.JSONDecodeError):
        return 'unknown'
