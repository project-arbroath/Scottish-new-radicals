-- REVIEW CANDIDATE ONLY. Never run without explicit hosted approval and preflight.
-- Run once, after migrations 009/010 and shared-budget.sql. A duplicate budget
-- row causes the transaction to fail; never reset a previously used budget.
BEGIN;
INSERT INTO public.synthetic_trial_request_budget (trial_id, kind) VALUES
 ('snr-website-integration-v1', 'r2_put'),
 ('snr-website-integration-v1', 'r2_read'),
 ('snr-website-integration-v1', 'r2_list'),
 ('snr-website-integration-v1', 'email_send'),
 ('snr-website-integration-v1', 'api_request'),
 ('snr-website-integration-v1', 'worker_request');
GRANT DELETE ON declaration_private.declarations TO declaration_trial_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON declaration_private.synthetic_withdrawal_tasks TO declaration_trial_runtime;
GRANT EXECUTE ON FUNCTION public.consume_synthetic_trial_attempt(text, text) TO declaration_trial_runtime;
COMMIT;
