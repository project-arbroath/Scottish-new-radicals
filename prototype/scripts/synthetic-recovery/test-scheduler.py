import importlib.util
from datetime import datetime, timezone
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('scheduler', Path(__file__).with_name('scheduler.py'))
scheduler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scheduler)


class SchedulerTest(unittest.TestCase):
    def test_next_hour_including_midnight(self):
        self.assertEqual(scheduler.seconds_to_next_hour(datetime(2026, 1, 1, 23, 59, 30, tzinfo=timezone.utc)), 30)
        self.assertEqual(scheduler.seconds_to_next_hour(datetime(2026, 1, 1, 12, tzinfo=timezone.utc)), 3600)


if __name__ == '__main__':
    unittest.main()
