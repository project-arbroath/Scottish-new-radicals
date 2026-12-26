import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('r2scheduler', Path(__file__).with_name('r2-scheduler.py'))
scheduler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scheduler)


class FakeR2(scheduler.R2):
    def __init__(self, mismatch=False, reject=False):
        self.objects, self.mismatch, self.reject = {}, mismatch, reject

    def request(self, key, target, source=None):
        if source:
            if self.reject:
                return 22, '403'
            if key in self.objects:
                return 22, '412'
            self.objects[key] = source.read_bytes()
            return 0, '200'
        if key not in self.objects:
            return 22, '404'
        target.write_bytes(b'wrong' if self.mismatch else self.objects[key])
        return 0, '200'


class R2SchedulerTest(unittest.TestCase):
    def test_upload_verify_retry_and_mismatch(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'synthetic.gpg'
            source.write_bytes(b'fake encrypted synthetic data')
            r2 = FakeR2()
            key = 'scheduled-synthetic/hourly-20260101T120000Z.dump.gpg'
            r2.put_verified(source, key)
            r2.put_verified(source, key)
            self.assertEqual(len(r2.objects), 1)
            r2.mismatch = True
            with self.assertRaises(RuntimeError):
                r2.put_verified(source, key)
            with self.assertRaises(RuntimeError):
                FakeR2(reject=True).put_verified(source, key)

    def test_scheduled_job_uploads_two_distinct_keys_and_stops_on_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            r2 = FakeR2()
            def backup(_args, env, check):
                Path(env['SYNTHETIC_BACKUP_FILE']).write_bytes(b'fake encrypted synthetic data')
                return type('Result', (), {'returncode': 0})()
            now = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
            with patch.object(scheduler.subprocess, 'run', backup):
                scheduler.run_once(r2, Path(directory), now)
            self.assertEqual(len(r2.objects), 3)
            self.assertIn('scheduled-synthetic/hourly-20260101T120000Z.dump.gpg', r2.objects)
            self.assertIn('scheduled-synthetic/daily-20260101T120000Z.dump.gpg', r2.objects)
            marker = json.loads(r2.objects['scheduled-synthetic/complete-20260101T120000Z.json'])
            self.assertEqual(marker['hourly'], 'hourly-20260101T120000Z.dump.gpg')
            self.assertEqual(marker['daily'], 'daily-20260101T120000Z.dump.gpg')
            with patch.object(scheduler.subprocess, 'run', backup):
                with self.assertRaises(RuntimeError):
                    scheduler.run_once(FakeR2(reject=True), Path(directory), now)

    def test_failure_records_local_alert_and_success_clears_it(self):
        with tempfile.TemporaryDirectory(prefix='snr-scheduler-synthetic-', dir='/private/tmp') as folder:
            root = Path(folder)
            with patch.object(scheduler, 'run_once', side_effect=RuntimeError('synthetic outage')):
                self.assertFalse(scheduler.supervised_run(None, root, root / 'monitor'))
            self.assertEqual(scheduler.synthetic_monitor.check(root / 'monitor'), 'failed')
            with patch.object(scheduler, 'run_once', return_value=None):
                self.assertTrue(scheduler.supervised_run(None, root, root / 'monitor'))
            self.assertEqual(scheduler.synthetic_monitor.check(root / 'monitor'), 'ok')

    def test_daily_upload_failure_does_not_publish_completion_marker(self):
        class DailyFailure(FakeR2):
            def put_verified(self, source, key):
                if '/daily-' in key:
                    raise RuntimeError('fabricated outage')
                return super().put_verified(source, key)
        with tempfile.TemporaryDirectory() as folder:
            store = DailyFailure()
            def backup(_args, env, check):
                Path(env['SYNTHETIC_BACKUP_FILE']).write_bytes(b'fabricated encrypted data')
                return type('Result', (), {'returncode': 0})()
            with patch.object(scheduler.subprocess, 'run', backup):
                with self.assertRaises(RuntimeError):
                    scheduler.run_once(store, Path(folder), datetime(2026, 1, 1, 12, tzinfo=timezone.utc))
            self.assertEqual(len(store.objects), 1)
            self.assertFalse(any('/complete-' in key for key in store.objects))


if __name__ == '__main__':
    unittest.main()
