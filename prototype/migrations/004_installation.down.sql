BEGIN;
DROP TABLE declaration_private.installation_transfers;
ALTER TABLE declaration_private.card_sessions DROP COLUMN offline_opt_in;
COMMIT;
