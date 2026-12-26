import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('healthjob', Path(__file__).with_name('r2-health-job.py'))
job = importlib.util.module_from_spec(spec)
spec.loader.exec_module(job)


class HealthJobTest(unittest.TestCase):
    def test_missing_configuration_does_not_call_remote(self):
        with patch.dict(os.environ, {}, clear=True):
            with patch.object(job.health, 'check') as check:
                self.assertEqual(job.main(), 1)
                check.assert_not_called()

    def test_failed_health_returns_nonzero_without_passing_secrets_to_children(self):
        env = {'SYNTHETIC_MONITOR_OPT_IN': 'yes', 'SYNTHETIC_R2_ACCOUNT_ID': 'a' * 32,
               'SYNTHETIC_R2_ACCESS_KEY': 'a' * 32, 'SYNTHETIC_R2_SECRET_KEY': 'b' * 64,
               'SYNTHETIC_HEALTHCHECK_UUID': '00000000-0000-4000-8000-000000000123'}
        def fail(_inventory):
            self.assertNotIn('SYNTHETIC_R2_SECRET_KEY', os.environ)
            self.assertNotIn('SYNTHETIC_HEALTHCHECK_UUID', os.environ)
            raise RuntimeError('synthetic outage')
        with patch.dict(os.environ, env, clear=True):
            with patch.object(job.health, 'check', fail):
                with patch.object(job.synthetic_healthchecks, 'signal') as signal:
                    self.assertEqual(job.main(), 1)
                    signal.assert_called_once_with('00000000-0000-4000-8000-000000000123', failed=True)


if __name__ == '__main__':
    unittest.main()
