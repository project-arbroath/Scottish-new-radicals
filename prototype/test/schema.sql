\set ON_ERROR_STOP on
BEGIN;
INSERT INTO declaration_private.declaration_versions VALUES ('synthetic-only', 'Synthetic fixture, not an approved declaration', decode(repeat('aa',32),'hex'));
INSERT INTO declaration_private.consent_versions VALUES ('synthetic-only', 'Synthetic fixture, not approved consent', decode(repeat('bb',32),'hex'));
INSERT INTO declaration_private.reference_reservations VALUES ('000000000001');
INSERT INTO declaration_private.declarations VALUES
 ('00000000-0000-4000-8000-000000000001', '000000000001', now(), 'email', 'active', 'synthetic-only', 'synthetic-only', 'explicit_checkbox_and_confirmation', now());
INSERT INTO declaration_private.confidential_details VALUES
 ('00000000-0000-4000-8000-000000000001', decode(repeat('cc',32),'hex'), '{"fixture":"synthetic"}');
INSERT INTO declaration_private.card_credentials (credential_digest, declaration_id, created_at, revoked_at) VALUES
 (decode(repeat('dd',32),'hex'), '00000000-0000-4000-8000-000000000001', now(), NULL);
DO $$
BEGIN
  BEGIN
    INSERT INTO declaration_private.reference_reservations VALUES ('000000000001');
    RAISE EXCEPTION 'Duplicate reference accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO declaration_private.reference_reservations VALUES ('123');
    RAISE EXCEPTION 'Invalid reference accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO declaration_private.reference_reservations VALUES ('000000000002');
  INSERT INTO declaration_private.declarations VALUES
   ('00000000-0000-4000-8000-000000000002', '000000000002', now(), 'email', 'active', 'synthetic-only', 'synthetic-only', 'explicit_checkbox_and_confirmation', now());
  BEGIN
    INSERT INTO declaration_private.confidential_details VALUES
     ('00000000-0000-4000-8000-000000000002', decode(repeat('cc',32),'hex'), '{}');
    RAISE EXCEPTION 'Duplicate confirmed email accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO declaration_private.card_credentials (credential_digest, declaration_id, created_at, revoked_at) VALUES
     (decode(repeat('ee',32),'hex'), '00000000-0000-4000-8000-000000000001', now(), NULL);
    RAISE EXCEPTION 'Two current card credentials accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF (SELECT count(*) FROM declaration_private.valid_credentials) <> 1 THEN
    RAISE EXCEPTION 'Valid credential missing';
  END IF;
  UPDATE declaration_private.declarations SET status = 'withdrawn' WHERE public_reference = '000000000001';
  IF (SELECT count(*) FROM declaration_private.valid_credentials) <> 0 THEN
    RAISE EXCEPTION 'Withdrawn declaration still validates';
  END IF;
  IF (SELECT active_declarations FROM declaration_private.active_total) <> 1 THEN
    RAISE EXCEPTION 'Active count includes withdrawal';
  END IF;
END $$;
ROLLBACK;
