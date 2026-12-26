import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('ledger', Path(__file__).with_name('synthetic-r2-ledger.py'))
ledger = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ledger)


class LedgerTest(unittest.TestCase):
    def test_create_exists_and_ambiguous_fail_closed(self):
        client = ledger.R2SyntheticLedger('a' * 32, 'test config')
        class Result:
            def __init__(self, code, http): self.returncode, self.stdout = code, http
        with patch.object(ledger.subprocess, 'run', return_value=Result(0, '200')):
            self.assertEqual(client.put_once('number', '000000000001'), 'created')
        with patch.object(ledger.subprocess, 'run', return_value=Result(22, '412')):
            self.assertEqual(client.put_once('number', '000000000001'), 'exists')
        for code, http in [(28, '000'), (22, '409'), (22, '403')]:
            with patch.object(ledger.subprocess, 'run', return_value=Result(code, http)):
                with self.assertRaises(RuntimeError): client.put_once('number', '000000000001')

    def test_input_scope_rejects_unsuitable_values(self):
        client = ledger.R2SyntheticLedger('a' * 32, 'test config')
        for kind, identity in [('number', '../escape'), ('number', '123'), ('withdrawal', 'not-a-uuid'), ('other', '0')]:
            with self.assertRaises(ValueError): client.put_once(kind, identity)


if __name__ == '__main__':
    unittest.main()
