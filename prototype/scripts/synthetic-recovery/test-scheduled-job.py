import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('scheduled_job', Path(__file__).with_name('r2-scheduled-job.py'))
job = importlib.util.module_from_spec(spec)
spec.loader.exec_module(job)


class ScheduledJobTest(unittest.TestCase):
    def test_missing_opt_in_or_credentials_never_runs(self):
        with patch.dict(os.environ, {}, clear=True):
            with patch.object(job.scheduler, 'supervised_run') as run:
                self.assertEqual(job.main(), 1)
                run.assert_not_called()

    def test_secrets_removed_before_child_job_and_failure_is_reported(self):
        with tempfile.TemporaryDirectory(prefix='snr-ci-synthetic-', dir='/private/tmp') as folder:
            env = {'SYNTHETIC_JOB_OPT_IN': 'yes', 'SYNTHETIC_R2_ACCOUNT_ID': 'a' * 32,
                   'SYNTHETIC_R2_ACCESS_KEY': 'a' * 32, 'SYNTHETIC_R2_SECRET_KEY': 'b' * 64,
                   'SYNTHETIC_HEALTHCHECK_UUID': '00000000-0000-4000-8000-000000000123',
                   'SYNTHETIC_SNAPSHOT_DIR': str(Path(folder) / 'snapshots')}
            def fake_run(_store, _path, _monitor):
                self.assertNotIn('SYNTHETIC_R2_ACCESS_KEY', os.environ)
                self.assertNotIn('SYNTHETIC_R2_SECRET_KEY', os.environ)
                self.assertNotIn('SYNTHETIC_HEALTHCHECK_UUID', os.environ)
                return False
            with patch.dict(os.environ, env, clear=True):
                with patch.object(job.scheduler, 'supervised_run', fake_run):
                    with patch.object(job.synthetic_healthchecks, 'signal') as signal:
                        self.assertEqual(job.main(), 1)
                        signal.assert_called_once_with('00000000-0000-4000-8000-000000000123', failed=True)

    def test_success_requires_independent_heartbeat_acceptance(self):
        with tempfile.TemporaryDirectory(prefix='snr-ci-synthetic-', dir='/private/tmp') as folder:
            env = {'SYNTHETIC_JOB_OPT_IN': 'yes', 'SYNTHETIC_R2_ACCOUNT_ID': 'a' * 32,
                   'SYNTHETIC_R2_ACCESS_KEY': 'a' * 32, 'SYNTHETIC_R2_SECRET_KEY': 'b' * 64,
                   'SYNTHETIC_HEALTHCHECK_UUID': '00000000-0000-4000-8000-000000000123',
                   'SYNTHETIC_SNAPSHOT_DIR': str(Path(folder) / 'snapshots')}
            with patch.dict(os.environ, env, clear=True):
                with patch.object(job.scheduler, 'supervised_run', return_value=True):
                    with patch.object(job.synthetic_healthchecks, 'signal', side_effect=RuntimeError('offline')):
                        self.assertEqual(job.main(), 1)


if __name__ == '__main__':
    unittest.main()
