from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest
import synthetic_monitor as monitor


class MonitorTest(unittest.TestCase):
    def test_heartbeat_success_failure_stale_and_corrupt(self):
        now = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
        with tempfile.TemporaryDirectory(prefix='snr-monitor-synthetic-', dir='/private/tmp') as folder:
            root = Path(folder)
            self.assertEqual(monitor.check(root, now), 'unknown')
            monitor.record(root, 'success', now)
            self.assertEqual(monitor.check(root, now), 'ok')
            self.assertEqual(monitor.check(root, now + timedelta(minutes=91)), 'missed')
            monitor.record(root, 'failure', now)
            self.assertEqual(monitor.check(root, now), 'failed')
            (root / 'heartbeat.json').write_text('{broken')
            self.assertEqual(monitor.check(root, now), 'unknown')

    def test_future_or_unknown_outcomes_fail_closed(self):
        now = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
        with tempfile.TemporaryDirectory(prefix='snr-monitor-synthetic-', dir='/private/tmp') as folder:
            root = Path(folder)
            monitor.record(root, 'success', now + timedelta(minutes=6))
            self.assertEqual(monitor.check(root, now), 'unknown')
            with self.assertRaises(ValueError): monitor.record(root, 'other', now)


if __name__ == '__main__':
    unittest.main()
