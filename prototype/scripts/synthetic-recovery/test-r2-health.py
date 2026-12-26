import hashlib
import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('r2health', Path(__file__).with_name('r2-health.py'))
health = importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)


class FakeInventory:
    def __init__(self):
        self.stamp = '20260101T120000Z'
        self.hourly = f'hourly-{self.stamp}.dump.gpg'
        self.daily = f'daily-{self.stamp}.dump.gpg'
        self.marker = f'scheduled-synthetic/complete-{self.stamp}.json'
        data = b'fabricated encrypted archive'
        value = {'version': 1, 'timestamp': self.stamp, 'hourly': self.hourly, 'daily': self.daily,
                 'sha256': hashlib.sha256(data).hexdigest()}
        self.objects = {self.marker: json.dumps(value).encode(), f'scheduled-synthetic/{self.hourly}': data,
                        f'scheduled-synthetic/{self.daily}': data}
    def list_markers(self): return [self.marker]
    def fetch(self, key):
        if key not in self.objects: raise RuntimeError('Synthetic R2 object unavailable')
        return self.objects[key]


class R2HealthTest(unittest.TestCase):
    def test_healthy_and_missing_or_modified_objects(self):
        now = datetime(2026, 1, 1, 12, 30, tzinfo=timezone.utc)
        inventory = FakeInventory()
        self.assertIn('match', health.check(inventory, now))
        del inventory.objects[f'scheduled-synthetic/{inventory.daily}']
        with self.assertRaisesRegex(RuntimeError, 'unavailable'): health.check(inventory, now)
        inventory = FakeInventory(); inventory.objects[f'scheduled-synthetic/{inventory.hourly}'] = b'corrupt'
        with self.assertRaisesRegex(RuntimeError, 'integrity'): health.check(inventory, now)

    def test_stale_future_and_malformed_marker(self):
        now = datetime(2026, 1, 1, 12, 30, tzinfo=timezone.utc)
        inventory = FakeInventory()
        with self.assertRaisesRegex(RuntimeError, '90 minutes'): health.check(inventory, now + timedelta(hours=2))
        with self.assertRaisesRegex(RuntimeError, 'future'): health.check(inventory, now - timedelta(hours=1))
        inventory.objects[inventory.marker] = b'{bad json'
        with self.assertRaisesRegex(RuntimeError, 'Invalid'): health.check(inventory, now)

    def test_inventory_unavailable_fails_closed(self):
        class Broken:
            def list_markers(self): raise RuntimeError('R2 unavailable')
        with self.assertRaisesRegex(RuntimeError, 'unavailable'): health.check(Broken())

    def test_pagination_collects_every_page_and_rejects_missing_continuation(self):
        pages = [
            b'<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Contents><Key>scheduled-synthetic/complete-20260101T110000Z.json</Key></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>test-token</NextContinuationToken></ListBucketResult>',
            b'<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Contents><Key>scheduled-synthetic/complete-20260101T120000Z.json</Key></Contents><IsTruncated>false</IsTruncated></ListBucketResult>'
        ]
        def fake_run(args, **_kwargs):
            Path(args[args.index('--output') + 1]).write_bytes(pages.pop(0))
            return type('Result', (), {'returncode': 0, 'stdout': '200'})()
        inventory = health.RemoteInventory('a' * 32, 'synthetic config')
        with patch.object(health.subprocess, 'run', fake_run):
            self.assertEqual(len(inventory.list_markers()), 2)
        pages.append(b'<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>true</IsTruncated></ListBucketResult>')
        with patch.object(health.subprocess, 'run', fake_run):
            with self.assertRaisesRegex(RuntimeError, 'Incomplete'): inventory.list_markers()


if __name__ == '__main__':
    unittest.main()
