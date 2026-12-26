#!/usr/bin/env python3
"""Integration check: isolated local synthetic PostgreSQL, GnuPG and fake R2."""
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).parent

def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded

scheduler = module('r2scheduler', 'r2-scheduler.py')
retention = module('localretention', 'local-retention.py')


class FakeR2:
    def __init__(self, fail=False): self.objects, self.fail = {}, fail
    def put_verified(self, source, key):
        if self.fail: raise RuntimeError('fabricated R2 outage')
        self.objects[key] = source.read_bytes()


class SupervisedIntegration(unittest.TestCase):
    def test_real_snapshot_with_fake_store_and_outage(self):
        if not os.environ.get('SYNTHETIC_DATABASE_URL') or not os.environ.get('SYNTHETIC_GPG_RECIPIENT'):
            self.skipTest('Isolated synthetic PostgreSQL and test GnuPG key are required')
        with tempfile.TemporaryDirectory(prefix='snr-supervised-synthetic-', dir='/private/tmp') as folder:
            root = Path(folder); snapshots = root / 'success'; snapshots.mkdir()
            store = FakeR2()
            self.assertTrue(scheduler.supervised_run(store, snapshots, root / 'heartbeat'))
            self.assertEqual(scheduler.synthetic_monitor.check(root / 'heartbeat'), 'ok')
            self.assertEqual(len(store.objects), 3)
            archive = next(snapshots.glob('hourly-*.dump.gpg'))
            self.assertTrue(retention.archive_is_readable(archive))
            faildir = root / 'failure'; faildir.mkdir()
            self.assertFalse(scheduler.supervised_run(FakeR2(fail=True), faildir, root / 'heartbeat'))
            self.assertEqual(scheduler.synthetic_monitor.check(root / 'heartbeat'), 'failed')


if __name__ == '__main__':
    unittest.main()
