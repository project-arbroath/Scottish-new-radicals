BEGIN;
GRANT USAGE ON SCHEMA declaration_private TO declaration_trial_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA declaration_private TO declaration_trial_runtime;
GRANT INSERT ON declaration_private.reference_reservations, declaration_private.audit_events TO declaration_trial_runtime;
GRANT INSERT, UPDATE, DELETE ON declaration_private.declarations TO declaration_trial_runtime;
GRANT INSERT, DELETE ON declaration_private.confidential_details TO declaration_trial_runtime;
GRANT INSERT, UPDATE, DELETE ON declaration_private.pending_requests,
  declaration_private.email_outbox, declaration_private.lifecycle_outbox,
  declaration_private.card_credentials, declaration_private.card_material,
  declaration_private.card_sessions, declaration_private.action_tokens,
  declaration_private.installation_transfers, declaration_private.email_abuse_windows,
  declaration_private.mail_transport_cooldowns, declaration_private.synthetic_withdrawal_tasks TO declaration_trial_runtime;
COMMIT;
