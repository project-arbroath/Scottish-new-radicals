"""Interactive, local-only secret setup. Never accepts an API key on the command line."""
import getpass
import json
import os
from pathlib import Path
import uuid

root = Path(__file__).resolve().parent.parent
folder = root / '.local'
folder.mkdir(mode=0o700, exist_ok=True)
path = folder / 'resend.json'
old = json.loads(path.read_text()) if path.exists() else {}
print('Synthetic tests only. Use a dedicated Resend test account/key. Never paste keys into chat.')
domain = input('Verified sending domain ID (UUID): ').strip()
sender = input('Sender email on that domain (bare address): ').strip().lower()
recipient = input('Fixed test recipient [delivered@resend.dev]: ').strip().lower() or 'delivered@resend.dev'
allowed = recipient.split('@')[-1] == 'resend.dev'
if not allowed and input('Confirm this is YOUR test inbox by typing OWNED TEST INBOX: ') != 'OWNED TEST INBOX':
    raise SystemExit('Cancelled; no configuration saved.')
key = getpass.getpass('Resend API key (hidden): ').strip()
routing = {'RESEND_DOMAIN_ID': domain, 'RESEND_FROM': sender, 'RESEND_TEST_TO': recipient}
transport = old.get('RESEND_TRANSPORT_ID') if all(old.get(k) == v for k, v in routing.items()) else None
config = dict(routing, RESEND_API_KEY=key, RESEND_TRANSPORT_ID=transport or str(uuid.uuid4()), RESEND_ALLOW_TEST_INBOX='false' if allowed else 'true')
# Exclusive temporary file, then atomic replacement, always owner-only.
temporary = folder / ('resend-' + str(uuid.uuid4()) + '.tmp')
fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, 'w') as output:
    json.dump(config, output)
    output.write('\n')
os.replace(temporary, path)
print('Saved private ignored configuration. Run npm run mail:check; no email is sent by that check.')
