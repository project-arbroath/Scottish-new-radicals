"""Opt-in synthetic-only Healthchecks.io ping; token is never printed."""
import re
from urllib import error, request

UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def signal(check_id, *, failed=False, opener=None):
    if not isinstance(check_id, str) or not UUID.fullmatch(check_id):
        raise ValueError('Invalid synthetic heartbeat configuration')
    if type(failed) is not bool:
        raise ValueError('Invalid synthetic heartbeat outcome')
    url = f'https://hc-ping.com/{check_id}' + ('/fail' if failed else '')
    client = opener or request.build_opener(NoRedirect())
    try:
        req = request.Request(url, data=b'', method='POST')
        with client.open(req, timeout=10) as response:
            # The provider can reply HTTP 200 for an unknown or rate-limited ID.
            if response.status != 200 or response.read(128).strip() != b'OK':
                raise RuntimeError('Synthetic heartbeat not accepted')
    except (OSError, error.URLError, ValueError):
        raise RuntimeError('Synthetic heartbeat unavailable') from None
