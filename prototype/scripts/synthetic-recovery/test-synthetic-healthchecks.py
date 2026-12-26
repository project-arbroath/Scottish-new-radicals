import io
import unittest
import synthetic_healthchecks as hc


class Response:
    status = 200
    def __init__(self, body): self.body = body
    def __enter__(self): return self
    def __exit__(self, *_args): pass
    def read(self, _limit): return self.body


class Opener:
    def __init__(self, body=b'OK'): self.body, self.requests = body, []
    def open(self, req, timeout):
        self.requests.append((req, timeout))
        return Response(self.body)


class HeartbeatTest(unittest.TestCase):
    def test_success_and_failure_have_empty_body_and_fixed_host(self):
        client = Opener(); ident = '00000000-0000-4000-8000-000000000123'
        hc.signal(ident, opener=client); hc.signal(ident, failed=True, opener=client)
        self.assertEqual(len(client.requests), 2)
        self.assertEqual(client.requests[0][0].data, b'')
        self.assertTrue(client.requests[1][0].full_url.endswith('/fail'))
        self.assertTrue(client.requests[0][0].full_url.startswith('https://hc-ping.com/'))

    def test_invalid_id_and_http_200_unknown_check_fail_closed(self):
        with self.assertRaises(ValueError): hc.signal('https://bad.example/', opener=Opener())
        with self.assertRaises(RuntimeError): hc.signal('00000000-0000-4000-8000-000000000123', opener=Opener(b'not found'))


if __name__ == '__main__':
    unittest.main()
