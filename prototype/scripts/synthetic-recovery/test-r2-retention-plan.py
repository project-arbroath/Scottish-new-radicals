import hashlib
import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('r2retention', Path(__file__).with_name('r2-retention-plan.py'))
retention = importlib.util.module_from_spec(spec)
spec.loader.exec_module(retention)


class Inventory:
    def __init__(self, count):
        self.objects = {}
        start = datetime(2026, 1, 1, tzinfo=timezone.utc)
        data = b'fabricated encrypted snapshot'
        for n in range(count):
            stamp = (start + timedelta(hours=6*n)).strftime('%Y%m%dT%H%M%SZ')
            hourly = f'hourly-{stamp}.dump.gpg'; daily = f'daily-{stamp}.dump.gpg'
            marker = {'version': 1, 'timestamp': stamp, 'hourly': hourly, 'daily': daily, 'sha256': hashlib.sha256(data).hexdigest()}
            self.objects[f'scheduled-synthetic/complete-{stamp}.json'] = json.dumps(marker).encode()
            self.objects[f'scheduled-synthetic/{hourly}'] = data
            self.objects[f'scheduled-synthetic/{daily}'] = data
    def list_markers(self): return [key for key in self.objects if '/complete-' in key]
    def fetch(self, key):
        if key not in self.objects: raise RuntimeError('Synthetic object missing')
        return self.objects[key]


class RetentionPlanTest(unittest.TestCase):
    def test_insufficient_history_produces_no_candidates(self):
        inventory = Inventory(10)
        result = retention.plan(inventory, lambda _: True, datetime(2026, 3, 1, tzinfo=timezone.utc))
        self.assertEqual(result['status'], 'insufficient_coverage')
        self.assertEqual(result['candidates'], [])

    def test_complete_inventory_selects_only_old_synthetic_points_without_mutation(self):
        inventory = Inventory(40); before = dict(inventory.objects)
        result = retention.plan(inventory, lambda data: data == b'fabricated encrypted snapshot', datetime(2026, 3, 1, tzinfo=timezone.utc))
        self.assertEqual(result['status'], 'review_only')
        self.assertGreaterEqual(len(result['keep']), 24)
        self.assertGreater(len(result['candidates']), 0)
        self.assertTrue(all(key.startswith('scheduled-synthetic/') for key in result['candidates']))
        self.assertEqual(before, inventory.objects)

    def test_bad_or_missing_keeper_stops_entire_plan(self):
        inventory = Inventory(40)
        latest = sorted(key for key in inventory.objects if '/hourly-' in key)[-1]
        inventory.objects[latest] = b'corrupted'
        with self.assertRaisesRegex(RuntimeError, 'integrity'):
            retention.plan(inventory, lambda _: True, datetime(2026, 3, 1, tzinfo=timezone.utc))
        inventory = Inventory(40)
        with self.assertRaisesRegex(RuntimeError, 'recovery verification'):
            retention.plan(inventory, lambda _: False, datetime(2026, 3, 1, tzinfo=timezone.utc))
        inventory = Inventory(40)
        latest = sorted(key for key in inventory.objects if '/daily-' in key)[-1]
        del inventory.objects[latest]
        with self.assertRaisesRegex(RuntimeError, 'missing'):
            retention.plan(inventory, lambda _: True, datetime(2026, 3, 1, tzinfo=timezone.utc))


if __name__ == '__main__':
    unittest.main()
