BEGIN;
ALTER TABLE declaration_private.card_credentials DROP COLUMN revocation_reason;
COMMIT;
