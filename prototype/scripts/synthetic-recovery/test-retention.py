import importlib.util
from datetime import datetime, timedelta
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('retention', Path(__file__).with_name('retention-plan.py'))
retention = importlib.util.module_from_spec(spec)
spec.loader.exec_module(retention)


class RetentionTest(unittest.TestCase):
    def test_latest_hourly_and_daily(self):
        start = datetime(2026, 1, 1)
        hourly = ['hourly-' + (start + timedelta(hours=i)).strftime('%Y%m%dT%H%M%SZ') + '.dump.gpg' for i in range(30)]
        daily = ['daily-' + (start + timedelta(days=i)).strftime('%Y%m%dT%H%M%SZ') + '.dump.gpg' for i in range(10)]
        keep, candidates = retention.plan(hourly + daily)
        self.assertEqual(set(keep), set(hourly[6:] + daily[3:]))
        self.assertEqual(set(candidates), set(hourly[:6] + daily[:3]))

    def test_unknown_and_invalid_names_fail_closed(self):
        for name in ['unrecognized.dump.gpg', 'daily-20260230T000000Z.dump.gpg']:
            with self.assertRaises(ValueError):
                retention.plan([name])

    def test_under_limit_keeps_everything(self):
        names = ['hourly-20260101T000000Z.dump.gpg', 'daily-20260101T000000Z.dump.gpg']
        self.assertEqual(retention.plan(names), (sorted(names), []))

    def test_daily_keeps_seven_distinct_days_even_with_duplicates(self):
        names = ['daily-20260101T000000Z.dump.gpg', 'daily-20260102T000000Z.dump.gpg', 'daily-20260102T120000Z.dump.gpg']
        keep, candidates = retention.plan(names)
        self.assertEqual(keep, [names[0], names[2]])
        self.assertEqual(candidates, [names[1]])


if __name__ == '__main__':
    unittest.main()
