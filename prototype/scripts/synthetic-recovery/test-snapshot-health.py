import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('snapshot_health', Path(__file__).with_name('snapshot-health.py'))
health = importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)


class HealthTest(unittest.TestCase):
    def test_missing_old_and_recent_snapshots(self):
        now = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            self.assertFalse(health.check(directory, now)[0])
            old = directory / ('hourly-' + (now - timedelta(hours=2)).strftime('%Y%m%dT%H%M%SZ') + '.dump.gpg')
            old.write_bytes(b'synthetic')
            self.assertFalse(health.check(directory, now)[0])
            recent = directory / ('hourly-' + now.strftime('%Y%m%dT%H%M%SZ') + '.dump.gpg')
            recent.write_bytes(b'synthetic')
            self.assertTrue(health.check(directory, now)[0])
            recent.write_bytes(b'')
            self.assertFalse(health.check(directory, now)[0])

    def test_future_snapshot_is_rejected(self):
        now = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            (directory / 'hourly-20260101T130000Z.dump.gpg').write_bytes(b'synthetic')
            self.assertFalse(health.check(directory, now)[0])


if __name__ == '__main__':
    unittest.main()
