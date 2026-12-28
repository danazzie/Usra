-- =============================================================================
-- Usra · 0004_leave_household.sql · records move with the person (PostgreSQL 16)
--
-- Needs 0001 and 0003. One transaction. Same admin role as 0001:
--   psql -v ON_ERROR_STOP=1 -f db/migrations/0004_leave_household.sql
--
-- When someone leaves a family plan, or a plan manager removes them, their own
-- profile, the profiles they manage, and everything filed under those profiles
-- move with them: into a new plan of their own, or into another family they
-- have already joined. Nothing is deleted except links that would otherwise
-- point across two families (see move_member_out below).
-- The activity log stays in the old household's chain, so that chain is not
-- broken; the person still sees every event about themself there.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

GRANT CREATE ON SCHEMA usra TO usra_authz;          -- revoked again at the end
SET LOCAL ROLE usra_owner;

-- A move changes household_id on many linked rows; the links only line up again
-- once every row has moved. Deferrable lets move_member_out() check them all at
-- its end. INITIALLY IMMEDIATE: every other statement is checked as before.
DO $fk$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace AND n.nspname = 'usra'
    WHERE c.contype = 'f' AND NOT c.condeferrable
      AND EXISTS (SELECT 1 FROM pg_attribute a
                  WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) AND a.attname = 'household_id')
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE', r.tbl, r.conname);
  END LOOP;
END
$fk$;

-- Grants and shares stay immutable, except that they may follow their person.
-- (The app has no UPDATE on household_id; only move_member_out() and ops do.)
CREATE OR REPLACE FUNCTION usra.access_grants_only_revoke() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL AND NEW.household_id IS NOT DISTINCT FROM OLD.household_id THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ005', MESSAGE = 'a revoked grant cannot be changed; create a new grant';
  END IF;
  IF (NEW.person_id, NEW.grantee_user_id, NEW.scopes, NEW.granted_by_user_id, NEW.created_at, NEW.expires_at)
     IS DISTINCT FROM
     (OLD.person_id, OLD.grantee_user_id, OLD.scopes, OLD.granted_by_user_id, OLD.created_at, OLD.expires_at)
     OR (OLD.revoked_at IS NOT NULL AND (NEW.revoked_at, NEW.revoked_by_user_id) IS DISTINCT FROM (OLD.revoked_at, OLD.revoked_by_user_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ005', MESSAGE = 'grants are immutable except for revocation';
  END IF;
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
    NEW.revoked_at := now();
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION usra.document_shares_only_revoke() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_keep text[] := ARRAY['revoked_at', 'revoked_by_user_id', 'household_id'];
BEGIN
  IF to_jsonb(NEW) - v_keep <> to_jsonb(OLD) - v_keep
     OR (OLD.revoked_at IS NOT NULL AND (NEW.revoked_at, NEW.revoked_by_user_id) IS DISTINCT FROM (OLD.revoked_at, OLD.revoked_by_user_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ005', MESSAGE = 'a share can only be cancelled, once';
  END IF;
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN NEW.revoked_at := now(); END IF;
  RETURN NEW;
END $$;

-- Files live under the household's prefix (and key). A move renames the keys in
-- the database at once; the worker copies each file to its new key, then marks
-- it done. Until then, read from from_key. Keys only: no health data here.
CREATE TABLE usra.storage_moves (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  household_id  uuid NOT NULL REFERENCES usra.households (id),
  from_key      text NOT NULL CHECK (char_length(from_key) <= 1024),
  to_key        text NOT NULL CHECK (char_length(to_key) <= 1024 AND starts_with(to_key, household_id::text || '/')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  done_at       timestamptz,
  CONSTRAINT storage_moves_to_key_key UNIQUE (to_key)
);
CREATE INDEX storage_moves_pending_idx ON usra.storage_moves (id) WHERE done_at IS NULL;
CREATE INDEX storage_moves_household_idx ON usra.storage_moves (household_id);
ALTER TABLE usra.storage_moves ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
-- No policies: reached only through the functions below (and by ops).
GRANT SELECT, INSERT, UPDATE, DELETE ON usra.storage_moves TO usra_ops;

GRANT SELECT, INSERT, UPDATE ON usra.storage_moves TO usra_authz;
GRANT UPDATE (household_id) ON usra.persons, usra.extracted_items, usra.passport_facts, usra.timeline_events,
  usra.supplies, usra.document_chunks, usra.chat_threads, usra.chat_messages, usra.chat_message_citations,
  usra.reminders, usra.document_shares, usra.document_share_items, usra.access_grants TO usra_authz;
GRANT UPDATE (household_id, object_key) ON usra.inbox_items TO usra_authz;
GRANT UPDATE (household_id, card_front_object_key, card_back_object_key) ON usra.coverages TO usra_authz;
GRANT SELECT, DELETE ON usra.chat_threads, usra.chat_messages, usra.chat_message_citations,
                         usra.document_chunks TO usra_authz;
GRANT DELETE ON usra.document_share_items, usra.household_members TO usra_authz;
GRANT UPDATE (role) ON usra.household_members TO usra_authz;   -- needed to lock the row (FOR UPDATE)
GRANT SELECT ON usra.timeline_events, usra.supplies TO usra_authz;

SET LOCAL ROLE usra_authz;

-- The move itself. Not callable by anyone: leave_household() and
-- remove_household_member() check who may do it, then call this.
--   p_to NULL -> a new household of the person's own, on the smallest plan that
--   holds their profiles (an assumption: see SCHEMA.md).
-- Deleted, because they would point across two families: citations in a chat
-- that moves to records that stay (or the other way round), and documents of
-- someone who stays inside a doctor's link of someone who moves.
CREATE FUNCTION usra.move_member_out(p_user uuid, p_from uuid, p_to uuid, p_action text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_persons uuid[];
  v_inbox uuid[];
  v_threads uuid[];
  v_shares uuid[];
  v_n integer;
  v_old_prefix integer := char_length(p_from::text) + 1;
BEGIN
  PERFORM 1 FROM usra.household_members m WHERE m.household_id = p_from AND m.user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ010', MESSAGE = 'not a member of this household';
  END IF;

  SELECT array_agg(p.id ORDER BY p.id) INTO v_persons
  FROM usra.persons p
  WHERE p.household_id = p_from AND (p.user_id = p_user OR p.managed_by_user_id = p_user);
  v_persons := coalesce(v_persons, '{}');
  PERFORM 1 FROM usra.persons p WHERE p.id = ANY (v_persons) FOR UPDATE;

  IF p_to IS NULL AND cardinality(v_persons) > 0 THEN
    SELECT count(*) INTO v_n FROM usra.persons p WHERE p.id = ANY (v_persons) AND p.archived_at IS NULL;
    INSERT INTO usra.households (name, plan, country_code, timezone, created_by_user_id)
    SELECT u.display_name,
           (SELECT pl.code FROM usra.plans pl WHERE pl.max_profiles >= greatest(v_n, 1)
            ORDER BY pl.max_profiles, pl.inbox_docs_per_month IS NULL, pl.code LIMIT 1),
           h.country_code, h.timezone, p_user
    FROM usra.households h, usra.users u WHERE h.id = p_from AND u.id = p_user
    RETURNING id INTO p_to;
    INSERT INTO usra.household_members (household_id, user_id, role) VALUES (p_to, p_user, 'owner');
  END IF;

  IF cardinality(v_persons) > 0 THEN
    SELECT array_agg(i.id) INTO v_inbox FROM usra.inbox_items i
    WHERE i.household_id = p_from
      AND (i.person_id = ANY (v_persons) OR (i.person_id IS NULL AND i.uploaded_by_user_id = p_user));
    SELECT array_agg(t.id) INTO v_threads FROM usra.chat_threads t
    WHERE t.household_id = p_from
      AND (t.person_id = ANY (v_persons) OR (t.person_id IS NULL AND t.user_id = p_user));
    SELECT array_agg(s.id) INTO v_shares FROM usra.document_shares s
    WHERE s.household_id = p_from AND s.person_id = ANY (v_persons);
    v_inbox := coalesce(v_inbox, '{}'); v_threads := coalesce(v_threads, '{}'); v_shares := coalesce(v_shares, '{}');

    DELETE FROM usra.chat_message_citations c
    USING usra.chat_messages m
    WHERE m.id = c.message_id AND c.household_id = p_from
      AND (m.thread_id = ANY (v_threads)) IS DISTINCT FROM
          coalesce((SELECT f.person_id = ANY (v_persons) FROM usra.passport_facts f WHERE f.id = c.passport_fact_id),
                   (SELECT k.inbox_item_id = ANY (v_inbox) FROM usra.document_chunks k WHERE k.id = c.chunk_id));
    DELETE FROM usra.document_share_items x
    WHERE x.household_id = p_from AND (x.share_id = ANY (v_shares)) <> (x.inbox_item_id = ANY (v_inbox));

    INSERT INTO usra.storage_moves (household_id, from_key, to_key)
    SELECT p_to, i.object_key, p_to::text || substr(i.object_key, v_old_prefix)
    FROM usra.inbox_items i WHERE i.id = ANY (v_inbox) AND i.file_deleted_at IS NULL
    UNION ALL
    SELECT p_to, k.key, p_to::text || substr(k.key, v_old_prefix)
    FROM usra.coverages c CROSS JOIN LATERAL (VALUES (c.card_front_object_key), (c.card_back_object_key)) k (key)
    WHERE c.household_id = p_from AND c.person_id = ANY (v_persons) AND k.key IS NOT NULL;

    SET CONSTRAINTS ALL DEFERRED;
    -- Plan limits of the destination are checked here, by the persons trigger.
    UPDATE usra.persons SET household_id = p_to WHERE id = ANY (v_persons);
    UPDATE usra.inbox_items SET household_id = p_to, object_key = p_to::text || substr(object_key, v_old_prefix)
      WHERE id = ANY (v_inbox);
    UPDATE usra.extracted_items SET household_id = p_to WHERE inbox_item_id = ANY (v_inbox) AND household_id <> p_to;
    UPDATE usra.document_chunks SET household_id = p_to WHERE inbox_item_id = ANY (v_inbox) AND household_id <> p_to;
    UPDATE usra.passport_facts  SET household_id = p_to WHERE household_id = p_from AND person_id = ANY (v_persons);
    UPDATE usra.coverages SET household_id = p_to,
        card_front_object_key = p_to::text || substr(card_front_object_key, v_old_prefix),
        card_back_object_key  = p_to::text || substr(card_back_object_key, v_old_prefix)
      WHERE household_id = p_from AND person_id = ANY (v_persons);
    UPDATE usra.timeline_events SET household_id = p_to WHERE household_id = p_from AND person_id = ANY (v_persons);
    UPDATE usra.supplies        SET household_id = p_to WHERE household_id = p_from AND person_id = ANY (v_persons);
    UPDATE usra.reminders       SET household_id = p_to WHERE household_id = p_from AND person_id = ANY (v_persons);
    UPDATE usra.access_grants   SET household_id = p_to WHERE household_id = p_from AND person_id = ANY (v_persons);
    UPDATE usra.document_shares SET household_id = p_to WHERE id = ANY (v_shares);
    UPDATE usra.document_share_items SET household_id = p_to WHERE share_id = ANY (v_shares);
    UPDATE usra.chat_threads    SET household_id = p_to WHERE id = ANY (v_threads);
    UPDATE usra.chat_messages   SET household_id = p_to WHERE thread_id = ANY (v_threads);
    UPDATE usra.chat_message_citations c SET household_id = p_to
      FROM usra.chat_messages m WHERE m.id = c.message_id AND m.thread_id = ANY (v_threads);
  END IF;

  DELETE FROM usra.household_members WHERE household_id = p_from AND user_id = p_user;
  SET CONSTRAINTS ALL IMMEDIATE;     -- every link is checked here, inside this call

  INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, action, object_type, object_id, details)
  VALUES (p_from, 'user', usra.current_user_id(), p_action, 'user', p_user::text,
          jsonb_build_object('profiles_moved', cardinality(v_persons)));
  IF p_to IS NOT NULL THEN
    INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, action, object_type, object_id, details)
    VALUES (p_to, 'user', usra.current_user_id(), 'household.records_moved_in', 'user', p_user::text,
            jsonb_build_object('profiles_moved', cardinality(v_persons)));
  END IF;
  RETURN p_to;
END $$;

-- You leave. Your records go to p_to_household_id (a family you have already
-- joined by invitation) or, if NULL, to a new plan of your own. Returns where
-- they are now (NULL if you had no profile here).
-- Whoever started a plan cannot leave it while others are still in it.
CREATE FUNCTION usra.leave_household(p_household_id uuid, p_to_household_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v_user uuid := usra.current_user_id();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'app.user_id is not set';
  END IF;
  IF p_to_household_id IS NOT NULL
     AND (p_to_household_id = p_household_id
          OR p_to_household_id NOT IN (SELECT usra.my_household_ids())) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'join that household before moving into it';
  END IF;
  IF EXISTS (SELECT 1 FROM usra.household_members m
             WHERE m.household_id = p_household_id AND m.user_id = v_user AND m.role = 'owner')
     AND (p_to_household_id IS NULL
          OR EXISTS (SELECT 1 FROM usra.household_members m
                     WHERE m.household_id = p_household_id AND m.user_id <> v_user)) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ010',
      MESSAGE = 'whoever started the plan cannot leave it while others are in it, or leave it for nowhere';
  END IF;
  RETURN usra.move_member_out(v_user, p_household_id, p_to_household_id, 'household.member_left');
END $$;

-- A plan manager removes someone. Their records go to a new plan of their own.
-- It gives the manager no look at those records.
CREATE FUNCTION usra.remove_household_member(p_household_id uuid, p_user_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
BEGIN
  IF p_household_id NOT IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'only a plan manager can remove members';
  END IF;
  IF p_user_id = usra.current_user_id() THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ010', MESSAGE = 'to remove yourself, leave the plan';
  END IF;
  IF EXISTS (SELECT 1 FROM usra.household_members m
             WHERE m.household_id = p_household_id AND m.user_id = p_user_id AND m.role = 'owner') THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ010', MESSAGE = 'whoever started the plan cannot be removed';
  END IF;
  RETURN usra.move_member_out(p_user_id, p_household_id, NULL, 'household.member_removed');
END $$;

-- Worker: files to copy, then mark each one done.
CREATE FUNCTION usra.pending_storage_moves(p_limit integer DEFAULT 100)
RETURNS TABLE (move_id bigint, from_key text, to_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$ SELECT s.id, s.from_key, s.to_key FROM usra.storage_moves s WHERE s.done_at IS NULL ORDER BY s.id LIMIT p_limit $$;
CREATE FUNCTION usra.finish_storage_move(p_move_id bigint) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$ UPDATE usra.storage_moves SET done_at = now() WHERE id = p_move_id AND done_at IS NULL RETURNING true $$;

GRANT EXECUTE ON FUNCTION usra.leave_household(uuid, uuid), usra.remove_household_member(uuid, uuid) TO usra_app;
GRANT EXECUTE ON FUNCTION usra.pending_storage_moves(integer), usra.finish_storage_move(bigint) TO usra_worker;

-- Leaving or removal goes through the functions above. A plain DELETE would
-- leave records behind, so the app may no longer delete memberships.
RESET ROLE;
SET LOCAL ROLE usra_owner;
DROP POLICY household_members_delete ON usra.household_members;
REVOKE DELETE ON usra.household_members FROM usra_app;

RESET ROLE;
REVOKE CREATE ON SCHEMA usra FROM usra_authz;

COMMIT;
