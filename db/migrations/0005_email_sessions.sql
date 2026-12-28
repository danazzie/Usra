-- =============================================================================
-- Usra · 0005_email_sessions.sql · sign-in by email code, and sessions
--
-- Needs 0001 and 0003. One transaction. Same admin role as 0001.
-- The server never stores a code or a session token, only their SHA-256.
-- Both tables are reached only through the functions below (no policies).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

GRANT CREATE ON SCHEMA usra TO usra_authz;          -- revoked again at the end
SET LOCAL ROLE usra_owner;

CREATE TABLE usra.login_codes (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email        text NOT NULL CHECK (email = lower(email) AND char_length(email) <= 254),
  code_sha256  bytea NOT NULL CHECK (octet_length(code_sha256) = 32),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  attempts     smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  used_at      timestamptz
);
CREATE INDEX login_codes_email_idx ON usra.login_codes (email, created_at DESC);

CREATE TABLE usra.sessions (
  token_sha256  bytea PRIMARY KEY CHECK (octet_length(token_sha256) = 32),
  user_id       uuid NOT NULL REFERENCES usra.users (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '30 days',
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz
);
CREATE INDEX sessions_user_idx ON usra.sessions (user_id);

ALTER TABLE usra.login_codes ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.sessions    ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON usra.login_codes, usra.sessions TO usra_authz;
GRANT SELECT, INSERT, UPDATE, DELETE ON usra.login_codes, usra.sessions TO usra_ops;
GRANT INSERT ON usra.users TO usra_authz;
GRANT UPDATE (email_verified_at) ON usra.users TO usra_authz;

SET LOCAL ROLE usra_authz;

-- Step 1. At most 5 codes per address per hour (UQ011).
CREATE FUNCTION usra.auth_start_email_login(p_email text, p_code_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
BEGIN
  IF (SELECT count(*) FROM usra.login_codes c
      WHERE c.email = lower(p_email) AND c.created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ011', MESSAGE = 'too many codes; try again later';
  END IF;
  INSERT INTO usra.login_codes (email, code_sha256) VALUES (lower(p_email), p_code_sha256);
END $$;

-- Step 2. Checks the newest code (5 tries). On success: finds the account with
-- this email, or creates one (sign-up), verifies the email and opens a session.
-- Returns no row on a wrong, used or expired code; never raises for those, so
-- the failed attempt is still counted.
CREATE FUNCTION usra.auth_finish_email_login(p_email text, p_code_sha256 bytea, p_session_sha256 bytea)
RETURNS TABLE (user_id uuid, is_new boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_email text := lower(p_email);
  v_code usra.login_codes;
  v_user uuid;
  v_new boolean := false;
BEGIN
  SELECT * INTO v_code FROM usra.login_codes c
  WHERE c.email = v_email ORDER BY c.created_at DESC, c.id DESC LIMIT 1 FOR UPDATE;
  IF v_code.id IS NULL OR v_code.used_at IS NOT NULL OR v_code.expires_at <= now() OR v_code.attempts >= 5 THEN
    RETURN;
  END IF;
  IF v_code.code_sha256 <> p_code_sha256 THEN
    UPDATE usra.login_codes SET attempts = attempts + 1 WHERE id = v_code.id;
    RETURN;
  END IF;
  UPDATE usra.login_codes SET used_at = now() WHERE id = v_code.id;

  SELECT u.id INTO v_user FROM usra.users u
  WHERE u.email = v_email AND u.deleted_at IS NULL
  ORDER BY u.email_verified_at IS NULL, u.created_at LIMIT 1;
  IF v_user IS NULL THEN
    INSERT INTO usra.users (email, email_verified_at) VALUES (v_email, now()) RETURNING id INTO v_user;
    v_new := true;
  ELSE
    UPDATE usra.users SET email_verified_at = now() WHERE id = v_user AND email_verified_at IS NULL;
  END IF;
  INSERT INTO usra.sessions (token_sha256, user_id) VALUES (p_session_sha256, v_user);
  RETURN QUERY SELECT v_user, v_new;
END $$;

-- Every request: the session's user, or NULL.
CREATE FUNCTION usra.auth_session_user(p_session_sha256 bytea) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  UPDATE usra.sessions s SET last_seen_at = now()
  FROM usra.users u
  WHERE s.token_sha256 = p_session_sha256 AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.id = s.user_id AND u.deleted_at IS NULL
  RETURNING s.user_id
$$;

CREATE FUNCTION usra.auth_end_session(p_session_sha256 bytea) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$ UPDATE usra.sessions SET revoked_at = now() WHERE token_sha256 = p_session_sha256 AND revoked_at IS NULL $$;

GRANT EXECUTE ON FUNCTION usra.auth_start_email_login(text, bytea), usra.auth_finish_email_login(text, bytea, bytea),
                          usra.auth_session_user(bytea), usra.auth_end_session(bytea) TO usra_app;

RESET ROLE;
REVOKE CREATE ON SCHEMA usra FROM usra_authz;
COMMIT;
