BEGIN;
ALTER TABLE declaration_private.card_credentials
  ADD COLUMN revocation_reason text CHECK (revocation_reason IN ('replacement', 'withdrawal'));
COMMIT;
