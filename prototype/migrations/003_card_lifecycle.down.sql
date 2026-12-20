BEGIN;
DROP TABLE declaration_private.lifecycle_outbox, declaration_private.card_sessions, declaration_private.card_material;
DROP INDEX declaration_private.one_open_action;
-- Destructive prototype rollback: replacement tokens cannot exist in old schema.
DELETE FROM declaration_private.action_tokens WHERE purpose='replacement';
ALTER TABLE declaration_private.action_tokens DROP CONSTRAINT action_tokens_purpose_check;
ALTER TABLE declaration_private.action_tokens ADD CONSTRAINT action_tokens_purpose_check
 CHECK (purpose IN ('recovery','withdrawal','email_change_old','email_change_new'));
COMMIT;
