-- =============================================================================
-- Usra · sign-in for the public demo's two fictional accounts.
-- Everyone who tries the demo signs in with the same address, so the rules for a real
-- address get in the way: 5 codes an hour would lock the sixth visitor out, and a new
-- code would cancel the one another visitor is still typing.
-- These two functions have neither rule, and refuse every address but those two
-- (.test is reserved: no real mailbox can have it). The server calls them only where the
-- code is shown on screen anyway (USRA_DEMO_CODES=1, server/src/auth.ts).
-- Real accounts keep usra.auth_start_email_login and usra.auth_finish_email_login.
-- =============================================================================
BEGIN;
GRANT CREATE ON SCHEMA usra TO usra_authz;
SET LOCAL ROLE usra_authz;

CREATE FUNCTION usra.is_demo_address(p_email text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$ SELECT lower(p_email) IN ('sara@usra-demo.test', 'mama@usra-demo.test') $$;

CREATE FUNCTION usra.auth_start_demo_login(p_email text, p_code_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
BEGIN
  IF NOT coalesce(usra.is_demo_address(p_email), false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not a demo account';
  END IF;
  INSERT INTO usra.login_codes (email, code_sha256) VALUES (lower(p_email), p_code_sha256);
END $$;

-- Any code that was shown, is not used and has not expired. Never creates an account.
CREATE FUNCTION usra.auth_finish_demo_login(p_email text, p_code_sha256 bytea, p_session_sha256 bytea)
RETURNS TABLE (user_id uuid, is_new boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_code bigint;
  v_user uuid;
BEGIN
  IF NOT coalesce(usra.is_demo_address(p_email), false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not a demo account';
  END IF;
  SELECT u.id INTO v_user FROM usra.users u WHERE u.email = lower(p_email) AND u.deleted_at IS NULL ORDER BY u.created_at LIMIT 1;
  IF v_user IS NULL THEN RETURN; END IF;
  SELECT c.id INTO v_code FROM usra.login_codes c
  WHERE c.email = lower(p_email) AND c.code_sha256 = p_code_sha256 AND c.used_at IS NULL AND c.expires_at > now()
  ORDER BY c.created_at DESC LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF v_code IS NULL THEN RETURN; END IF;
  UPDATE usra.login_codes SET used_at = now() WHERE id = v_code;
  INSERT INTO usra.sessions (token_sha256, user_id) VALUES (p_session_sha256, v_user);
  RETURN QUERY SELECT v_user, false;
END $$;

REVOKE ALL ON FUNCTION usra.is_demo_address(text), usra.auth_start_demo_login(text, bytea), usra.auth_finish_demo_login(text, bytea, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION usra.auth_start_demo_login(text, bytea), usra.auth_finish_demo_login(text, bytea, bytea) TO usra_app;

RESET ROLE;
REVOKE CREATE ON SCHEMA usra FROM usra_authz;
COMMIT;
