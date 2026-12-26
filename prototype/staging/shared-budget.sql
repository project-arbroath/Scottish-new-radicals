-- Local trial preparation only; do not apply to a hosted database without approval.
-- The initial rows must be created once by the trial operator and never reset
-- during a trial. Grant only EXECUTE on the function to the runtime role after
-- review; do not grant it direct table access.
CREATE TABLE synthetic_trial_request_budget (
  trial_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('r2_put', 'r2_read', 'r2_list', 'email_send', 'api_request', 'worker_request')),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  PRIMARY KEY (trial_id, kind)
);
REVOKE ALL ON TABLE public.synthetic_trial_request_budget FROM PUBLIC;

CREATE FUNCTION public.consume_synthetic_trial_attempt(p_trial text, p_kind text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer; maximum integer;
BEGIN
  IF p_trial IS DISTINCT FROM 'snr-website-integration-v1' THEN RETURN NULL; END IF;
  maximum := CASE p_kind WHEN 'r2_put' THEN 6 WHEN 'r2_read' THEN 120
    WHEN 'r2_list' THEN 2 WHEN 'email_send' THEN 8 WHEN 'api_request' THEN 120
    WHEN 'worker_request' THEN 4 ELSE NULL END;
  IF maximum IS NULL THEN RETURN NULL; END IF;
  UPDATE public.synthetic_trial_request_budget SET used = used + 1
    WHERE trial_id = p_trial AND kind = p_kind AND used < maximum
    RETURNING used INTO n;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.consume_synthetic_trial_attempt(text, text) FROM PUBLIC;
