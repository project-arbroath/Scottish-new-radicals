import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('r2restore', Path(__file__).with_name('r2-restore-test.py'))
restore = importlib.util.module_from_spec(spec)
spec.loader.exec_module(restore)


class RestoreTest(unittest.TestCase):
    def test_invalid_name_and_failed_download_never_restore(self):
        with patch.object(sys, 'argv', ['r2-restore-test.py', '../evil']):
            with patch.object(restore.subprocess, 'run') as command:
                self.assertEqual(restore.main(), 1)
                command.assert_not_called()
        class Unavailable:
            def __init__(self, *_args): pass
            def request(self, *_args): return 22, '403'
        with patch.object(sys, 'argv', ['r2-restore-test.py', 'hourly-20261220T210921Z.dump.gpg']):
            with patch.object(restore.scheduler, 'credentials', return_value=('a' * 32, 'test')):
                with patch.object(restore.scheduler, 'R2', Unavailable):
                    with patch.object(restore.subprocess, 'run') as command:
                        self.assertEqual(restore.main(), 1)
                        command.assert_not_called()


if __name__ == '__main__':
    unittest.main()
