-- =============================================================================
-- 0013 · Ten more stories.
--   BK5  change or cancel a booking        tasks/actions kinds 'change' and 'cancel'
--   AP6  the clinic changed something      a new action, so it needs its own approval
--   MS4  a medicine reorder                tasks.supply_id; the worker may add a delivery
--   PR8  a one-page summary for a doctor   document_shares.include_summary
--   AP9  finished or stuck, on Today       task_news_seen
--   PR5  who has handled what              usra.handled_for()
--   Questions for the doctor               visit_questions
--   A pass for a driver or nanny           helper_passes: time, place, what to bring. Nothing else.
-- The rule from 0007 stays: an approval covers one exact payload, and nothing is
-- sent, changed, cancelled or ordered without one.
-- =============================================================================
BEGIN;

ALTER TABLE usra.tasks   DROP CONSTRAINT tasks_kind_check,
  ADD CONSTRAINT tasks_kind_check   CHECK (kind IN ('booking', 'share', 'call', 'order', 'change', 'cancel'));
ALTER TABLE usra.actions DROP CONSTRAINT actions_kind_check,
  ADD CONSTRAINT actions_kind_check CHECK (kind IN ('book', 'send_card', 'call', 'order', 'change', 'cancel'));
ALTER TABLE usra.tasks ADD COLUMN supply_id uuid,
  ADD CONSTRAINT tasks_supply_fkey FOREIGN KEY (household_id, supply_id) REFERENCES usra.supplies (household_id, id);

-- After a yes, the worker moves the calendar entry to the new time, or files the order it placed.
GRANT UPDATE (starts_at, ends_at, next_occurrence_at, notes) ON usra.timeline_events TO usra_worker;
GRANT INSERT ON usra.deliveries TO usra_worker;
CREATE POLICY deliveries_insert ON usra.deliveries FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('request_actions')));

-- PR8. The summary is put together when the doctor opens the link; no copy of it is kept.
ALTER TABLE usra.document_shares ADD COLUMN include_summary boolean NOT NULL DEFAULT false;

-- Questions for the doctor -----------------------------------------------------
CREATE TABLE usra.visit_questions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL,
  person_id           uuid NOT NULL,
  timeline_event_id   uuid NOT NULL,
  question            text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 300),
  asked_at            timestamptz,
  created_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, timeline_event_id, person_id) REFERENCES usra.timeline_events (household_id, id, person_id) ON DELETE CASCADE
);
CREATE INDEX visit_questions_event_idx ON usra.visit_questions (timeline_event_id, created_at);
ALTER TABLE usra.visit_questions ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY visit_questions_all ON usra.visit_questions FOR ALL
  USING (person_id IN (SELECT usra.my_person_ids('manage_timeline')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')));
GRANT SELECT, DELETE ON usra.visit_questions TO usra_app;
GRANT INSERT (household_id, person_id, timeline_event_id, question, created_by_user_id) ON usra.visit_questions TO usra_app;
GRANT UPDATE (asked_at) ON usra.visit_questions TO usra_app;

-- A pass for a driver or nanny -------------------------------------------------
-- It stops by itself three hours after the visit ends. The title of the visit is a
-- health detail, so the page never shows it (see usra.open_helper_pass).
CREATE TABLE usra.helper_passes (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL,
  person_id           uuid NOT NULL,
  timeline_event_id   uuid NOT NULL,
  helper_label        text NOT NULL CHECK (char_length(helper_label) BETWEEN 1 AND 80),     -- "Driver"
  bring               text CHECK (char_length(bring) BETWEEN 1 AND 500),
  note                text CHECK (char_length(note) BETWEEN 1 AND 500),
  token_sha256        bytea NOT NULL UNIQUE CHECK (octet_length(token_sha256) = 32),
  created_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  revoked_at          timestamptz,
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, timeline_event_id, person_id) REFERENCES usra.timeline_events (household_id, id, person_id) ON DELETE CASCADE
);
CREATE INDEX helper_passes_event_idx ON usra.helper_passes (timeline_event_id);
ALTER TABLE usra.helper_passes ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY helper_passes_select ON usra.helper_passes FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('manage_timeline')));
CREATE POLICY helper_passes_insert ON usra.helper_passes FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')) AND created_by_user_id = usra.current_user_id() AND revoked_at IS NULL);
CREATE POLICY helper_passes_revoke ON usra.helper_passes FOR UPDATE
  USING (revoked_at IS NULL AND person_id IN (SELECT usra.my_person_ids('manage_timeline')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')));
GRANT SELECT, INSERT ON usra.helper_passes TO usra_app;
GRANT UPDATE (revoked_at) ON usra.helper_passes TO usra_app;

-- AP9: which news about a task each person has already seen ----------------------
CREATE TABLE usra.task_news_seen (
  household_id  uuid NOT NULL,
  task_id       uuid NOT NULL,
  user_id       uuid NOT NULL REFERENCES usra.users (id),
  seen_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, task_id),
  FOREIGN KEY (household_id, task_id) REFERENCES usra.tasks (household_id, id) ON DELETE CASCADE
);
CREATE INDEX task_news_seen_task_idx ON usra.task_news_seen (household_id, task_id);
ALTER TABLE usra.task_news_seen ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY task_news_seen_own ON usra.task_news_seen FOR ALL
  USING (user_id = usra.current_user_id())
  WITH CHECK (user_id = usra.current_user_id() AND task_id IN (SELECT t.id FROM usra.tasks t));
GRANT SELECT, INSERT ON usra.task_news_seen TO usra_app;
GRANT UPDATE (seen_at) ON usra.task_news_seen TO usra_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON usra.visit_questions, usra.helper_passes, usra.task_news_seen TO usra_ops;

-- =============================================================================
-- Functions owned by usra_authz
-- =============================================================================
GRANT SELECT ON usra.helper_passes, usra.tasks TO usra_authz;
GRANT CREATE ON SCHEMA usra TO usra_authz;
SET LOCAL ROLE usra_authz;

-- PR8: the parts of the record on the one page. It runs with the caller's own rights:
-- the family previews exactly what the doctor will see. Values stay as they were written.
CREATE FUNCTION usra.health_summary(p_person uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, usra
AS $$
  WITH f AS (
    SELECT kind, value, occurred_on, approved_at, coalesce(value->>'label', value->>'name') AS label
    FROM usra.passport_facts WHERE person_id = p_person AND status = 'active'
  ), day AS (SELECT (now() AT TIME ZONE 'Asia/Qatar')::date AS today)
  SELECT jsonb_build_object(
    'allergies', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', coalesce(value->>'name', label), 'reaction', coalesce(value->>'reaction', value->>'details')) ORDER BY label), '[]')
                  FROM f WHERE kind = 'allergy' AND NOT coalesce((value->>'none_known')::boolean, false)),
    'no_known_allergies', EXISTS (SELECT 1 FROM f WHERE kind = 'allergy' AND (value->>'none_known')::boolean),
    'conditions', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', coalesce(value->>'name', label), 'details', value->>'details') ORDER BY label), '[]') FROM f WHERE kind = 'condition'),
    'medicines', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', m.name, 'directions', m.directions) ORDER BY m.name), '[]') FROM (
                    SELECT DISTINCT ON (lower(x.name)) x.name, x.directions FROM (
                      SELECT s.name, s.directions_as_written AS directions, 0 AS rank, now() AS at FROM usra.supplies s
                      WHERE s.person_id = p_person AND s.kind = 'medicine' AND s.status = 'active'
                      UNION ALL SELECT label, value->>'details', 1, approved_at FROM f WHERE kind = 'medication') x
                    WHERE x.name IS NOT NULL ORDER BY lower(x.name), x.rank, x.at DESC) m),
    'vaccinations', (SELECT coalesce(jsonb_agg(jsonb_build_object('label', label, 'date', occurred_on) ORDER BY occurred_on DESC NULLS LAST), '[]')
                     FROM f, day WHERE kind = 'immunisation_record' AND (occurred_on IS NULL OR occurred_on <= today)),
    'visits', (SELECT coalesce(jsonb_agg(v.j ORDER BY v.occurred_on DESC), '[]') FROM (
                 SELECT occurred_on, jsonb_build_object('label', label, 'date', occurred_on, 'place', value->>'place', 'details', value->>'details') AS j
                 FROM f, day WHERE kind IN ('visit', 'check_up') AND occurred_on <= today AND value->>'due_within_days' IS NULL ORDER BY occurred_on DESC LIMIT 5) v),
    'results', (SELECT coalesce(jsonb_agg(v.j ORDER BY v.occurred_on DESC), '[]') FROM (
                 SELECT occurred_on, jsonb_build_object('label', label, 'date', occurred_on, 'place', value->>'place', 'details', value->>'details') AS j
                 FROM f, day WHERE kind = 'test_result' AND occurred_on <= today ORDER BY occurred_on DESC LIMIT 8) v))
$$;

-- What a doctor's link shows above the documents, if the family chose to include it. Every opening is logged.
CREATE FUNCTION usra.open_share_summary(p_token_sha256 bytea)
RETURNS TABLE (person_name text, date_of_birth date, expires_at timestamptz, summary jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v_share usra.document_shares;
BEGIN
  SELECT s.* INTO v_share FROM usra.document_shares s
  WHERE s.token_sha256 = p_token_sha256 AND s.include_summary AND s.revoked_at IS NULL AND s.expires_at > now();
  IF v_share.id IS NULL THEN RETURN; END IF;
  INSERT INTO usra.audit_events (household_id, actor_kind, person_id, action, object_type, object_id)
  VALUES (v_share.household_id, 'system', v_share.person_id, 'share.opened', 'document_share', v_share.id::text);
  RETURN QUERY SELECT p.display_name, p.date_of_birth, v_share.expires_at, usra.health_summary(p.id)
               FROM usra.persons p WHERE p.id = v_share.person_id;
END $$;

-- What a driver's pass shows. The visit's title and notes are left out on purpose.
CREATE FUNCTION usra.open_helper_pass(p_token_sha256 bytea)
RETURNS TABLE (helper_label text, person_name text, place text, starts_at timestamptz, all_day boolean, cancelled boolean, bring text, note text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v_pass usra.helper_passes; v_event usra.timeline_events;
BEGIN
  SELECT h.* INTO v_pass FROM usra.helper_passes h WHERE h.token_sha256 = p_token_sha256 AND h.revoked_at IS NULL;
  IF v_pass.id IS NULL THEN RETURN; END IF;
  SELECT e.* INTO v_event FROM usra.timeline_events e WHERE e.id = v_pass.timeline_event_id;
  IF coalesce(v_event.ends_at, v_event.starts_at + CASE WHEN v_event.all_day THEN interval '15 hours' ELSE interval '1 hour' END) + interval '3 hours' <= now() THEN RETURN; END IF;
  INSERT INTO usra.audit_events (household_id, actor_kind, person_id, action, object_type, object_id)
  VALUES (v_pass.household_id, 'system', v_pass.person_id, 'pass.opened', 'helper_pass', v_pass.id::text);
  RETURN QUERY SELECT v_pass.helper_label, p.display_name, v_event.location, v_event.starts_at, v_event.all_day, v_event.status = 'cancelled', v_pass.bring, v_pass.note
               FROM usra.persons p WHERE p.id = v_pass.person_id;
END $$;

-- PR5: for someone two people help. The activity log itself is for the person and the plan's owner;
-- a helper sees only what was done to help, by whom and when, and never who looked at the record.
-- Lines about something that no longer exists, or was made again since, are left out.
CREATE FUNCTION usra.handled_for(p_person uuid)
RETURNS TABLE (occurred_at timestamptz, user_id uuid, name text, action text, about text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT a.occurred_at, a.actor_user_id, u.display_name, a.action, coalesce(t.title, s.name, i.title, i.original_filename)
  FROM usra.audit_events a
  JOIN usra.users u ON u.id = a.actor_user_id
  LEFT JOIN usra.timeline_events t ON a.object_type = 'timeline_event' AND t.id::text = a.object_id AND t.created_at <= a.occurred_at
  LEFT JOIN usra.supplies s        ON a.object_type = 'supply'         AND s.id::text = a.object_id AND s.created_at <= a.occurred_at
  LEFT JOIN usra.inbox_items i     ON a.object_type = 'inbox_item'     AND i.id::text = a.object_id AND i.created_at <= a.occurred_at
                                  AND i.status <> 'rejected' AND p_person IN (SELECT usra.my_person_ids('view_documents'))
  WHERE a.person_id = p_person AND p_person IN (SELECT usra.my_person_ids('view_passport'))
    AND a.actor_kind = 'user' AND a.occurred_at > now() - interval '30 days'
    AND a.action IN ('timeline.added', 'timeline.changed', 'timeline.done', 'timeline.cancelled', 'supply.added', 'supply.refilled', 'inbox.filed')
    AND coalesce(t.id, s.id, i.id) IS NOT NULL
  ORDER BY a.occurred_at DESC LIMIT 30
$$;

-- How many people look after this person: themself or whoever manages them, and everyone they gave a part to.
CREATE FUNCTION usra.helpers_of(p_person uuid) RETURNS TABLE (user_id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT DISTINCT u.id, u.display_name FROM usra.users u
  WHERE p_person IN (SELECT usra.my_person_ids('view_passport')) AND u.id IN (
    SELECT coalesce(p.user_id, p.managed_by_user_id) FROM usra.persons p WHERE p.id = p_person
    UNION SELECT g.grantee_user_id FROM usra.access_grants g
    WHERE g.person_id = p_person AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())
      AND g.scopes && ARRAY['manage_timeline', 'request_actions', 'approve_actions'])
$$;

REVOKE ALL ON FUNCTION usra.health_summary(uuid), usra.open_share_summary(bytea), usra.open_helper_pass(bytea),
                       usra.handled_for(uuid), usra.helpers_of(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION usra.health_summary(uuid), usra.open_share_summary(bytea), usra.open_helper_pass(bytea),
                          usra.handled_for(uuid), usra.helpers_of(uuid) TO usra_app;

RESET ROLE;
REVOKE CREATE ON SCHEMA usra FROM usra_authz;
COMMIT;
