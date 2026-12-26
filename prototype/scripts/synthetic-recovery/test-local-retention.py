import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('local_retention', Path(__file__).with_name('local-retention.py'))
local = importlib.util.module_from_spec(spec)
spec.loader.exec_module(local)


def populate(directory):
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    hourly = ['hourly-' + (start + timedelta(hours=n)).strftime('%Y%m%dT%H%M%SZ') + '.dump.gpg' for n in range(26)]
    daily = ['daily-' + (start + timedelta(days=n)).strftime('%Y%m%dT%H%M%SZ') + '.dump.gpg' for n in range(8)]
    for name in hourly + daily:
        (directory / name).write_bytes(b'fabricated encrypted archive')
    return hourly, daily


class LocalRetentionTest(unittest.TestCase):
    def test_valid_keepers_then_only_expired_local_files_removed(self):
        with tempfile.TemporaryDirectory(prefix='snr-retention-synthetic-', dir='/private/tmp') as folder:
            root = Path(folder); hourly, daily = populate(root)
            keep, removed = local.prune(root, verify=lambda path: path.read_bytes() == b'fabricated encrypted archive', now=datetime(2026, 2, 1, tzinfo=timezone.utc))
            self.assertEqual(set(removed), set(hourly[:2] + daily[:1]))
            self.assertEqual(set(p.name for p in root.iterdir()), set(keep))
            self.assertEqual(len(keep), 31)

    def test_bad_keeper_or_changed_inventory_never_deletes(self):
        with tempfile.TemporaryDirectory(prefix='snr-retention-synthetic-', dir='/private/tmp') as folder:
            root = Path(folder); populate(root); names = set(p.name for p in root.iterdir())
            with self.assertRaisesRegex(ValueError, 'verification'):
                local.prune(root, verify=lambda _path: False, now=datetime(2026, 2, 1, tzinfo=timezone.utc))
            self.assertEqual(names, set(p.name for p in root.iterdir()))
            def mutate(_path):
                (root / 'unexpected').write_bytes(b'changed')
                return True
            with self.assertRaisesRegex(ValueError, 'Inventory changed'):
                local.prune(root, verify=mutate, now=datetime(2026, 2, 1, tzinfo=timezone.utc))
            self.assertTrue(names.issubset(set(p.name for p in root.iterdir())))

    def test_refuses_non_synthetic_directory(self):
        with tempfile.TemporaryDirectory(prefix='snr-other-', dir='/private/tmp') as folder:
            with self.assertRaisesRegex(ValueError, 'outside'):
                local.prune(Path(folder))


if __name__ == '__main__':
    unittest.main()
