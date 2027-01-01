-- =============================================================================
-- 0014 · Six more stories.
--   IC5      insurance pre-approval        tasks/actions kind 'preapproval', counterparty kind 'insurer'
--   AP8      repeat orders with a limit    standing_orders: one approval, and only within it
--   Forms    a form filled from the record forms: every answer keeps where it came from
--   Arabic   a letter in another language  inbox_items.language and translation, checked before it is filed
--   OP1 OP2  a person at Usra helps        operators, task_handovers, ops_access, usra.ops_*()
--   PR6      a simple page for approvals   simple_links
-- The rule from 0007 stays: an approval covers one exact payload. A standing order is such a
-- payload too: it names the item, the pack and the highest price, and covers nothing beyond them.
-- =============================================================================
BEGIN;

ALTER TABLE usra.tasks   DROP CONSTRAINT tasks_kind_check, DROP CONSTRAINT tasks_counterparty_kind_check,
  ADD CONSTRAINT tasks_kind_check   CHECK (kind IN ('booking', 'share', 'call', 'order', 'change', 'cancel', 'preapproval', 'repeat')),
  ADD CONSTRAINT tasks_counterparty_kind_check CHECK (counterparty_kind IN ('clinic', 'dentist', 'pharmacy', 'optician', 'hearing', 'lab', 'insurer'));
ALTER TABLE usra.actions DROP CONSTRAINT actions_kind_check,
  ADD CONSTRAINT actions_kind_check CHECK (kind IN ('book', 'send_card', 'call', 'order', 'change', 'cancel', 'preapproval', 'repeat'));
ALTER TABLE usra.counterparties DROP CONSTRAINT counterparties_kind_check,
  ADD CONSTRAINT counterparties_kind_check CHECK (kind IN ('clinic', 'dentist', 'pharmacy', 'optician', 'hearing', 'lab', 'insurer'));

-- AP8: repeat orders -----------------------------------------------------------
-- It exists only if its set-up request was approved as it stands (the policy below checks).
CREATE TABLE usra.standing_orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL,
  person_id           uuid NOT NULL,
  supply_id           uuid NOT NULL,
  counterparty_id     text NOT NULL REFERENCES usra.counterparties (id),
  item                text NOT NULL CHECK (char_length(item) BETWEEN 1 AND 200),
  pack                text NOT NULL CHECK (char_length(pack) BETWEEN 1 AND 60),
  price_limit_qar     numeric(8,2) NOT NULL CHECK (price_limit_qar > 0),
  next_on             date NOT NULL,                       -- the next day Usra orders it
  action_id           uuid NOT NULL UNIQUE,                -- the request that was approved
  payload_sha256      bytea NOT NULL,
  approved_by_user_id uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  stopped_at          timestamptz,
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, supply_id, person_id) REFERENCES usra.supplies (household_id, id, person_id),
  FOREIGN KEY (household_id, action_id, payload_sha256) REFERENCES usra.actions (household_id, id, payload_sha256)
);
CREATE UNIQUE INDEX standing_orders_one_active ON usra.standing_orders (supply_id) WHERE stopped_at IS NULL;
ALTER TABLE usra.standing_orders ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY standing_orders_select ON usra.standing_orders FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')) OR person_id IN (SELECT usra.my_person_ids('request_actions')));
CREATE POLICY standing_orders_insert ON usra.standing_orders FOR INSERT
  WITH CHECK (approved_by_user_id = usra.current_user_id() AND stopped_at IS NULL
              AND EXISTS (SELECT 1 FROM usra.approvals p WHERE p.action_id = standing_orders.action_id AND p.payload_sha256 = standing_orders.payload_sha256
                          AND p.decision = 'approved' AND p.approved_by_user_id = usra.current_user_id()));
CREATE POLICY standing_orders_update ON usra.standing_orders FOR UPDATE
  USING (stopped_at IS NULL AND person_id IN (SELECT usra.my_person_ids('request_actions')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('request_actions')));
GRANT SELECT ON usra.standing_orders TO usra_app, usra_worker;
GRANT UPDATE (stopped_at) ON usra.standing_orders TO usra_app;
GRANT INSERT, UPDATE (next_on) ON usra.standing_orders TO usra_worker;
-- A repeat order starts its own task, in the name of whoever approved the standing order.
GRANT INSERT ON usra.tasks TO usra_worker;

-- Forms ------------------------------------------------------------------------
-- answers: [{key, value, source, edited}]. A gap stays empty: Usra never guesses one.
CREATE TABLE usra.forms (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL,
  person_id           uuid NOT NULL,
  template_id         text NOT NULL CHECK (template_id ~ '^[a-z][a-z0-9_]{1,40}$'),
  answers             jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'array'),
  checked_at          timestamptz,                         -- a person read it all
  created_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id)
);
CREATE INDEX forms_person_idx ON usra.forms (person_id, created_at DESC);
CREATE TRIGGER forms_updated_at BEFORE UPDATE ON usra.forms FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
ALTER TABLE usra.forms ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY forms_all ON usra.forms FOR ALL
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')) AND person_id IN (SELECT usra.my_person_ids('manage_timeline')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('view_passport')) AND person_id IN (SELECT usra.my_person_ids('manage_timeline')));
GRANT SELECT, DELETE ON usra.forms TO usra_app;
GRANT INSERT (household_id, person_id, template_id, answers, created_by_user_id) ON usra.forms TO usra_app;
GRANT UPDATE (answers, checked_at) ON usra.forms TO usra_app;

-- A letter in another language ---------------------------------------------------
-- translation: [{original, english}], one entry per line or paragraph, so the two can be compared.
ALTER TABLE usra.inbox_items
  ADD COLUMN language text NOT NULL DEFAULT 'en' CHECK (language ~ '^[a-z]{2}$'),
  ADD COLUMN translation jsonb CHECK (jsonb_typeof(translation) = 'array'),
  ADD COLUMN translation_checked_at timestamptz,
  ADD COLUMN translation_checked_by_user_id uuid REFERENCES usra.users (id),
  ADD CONSTRAINT inbox_items_translation_checked CHECK (status <> 'filed' OR translation IS NULL OR translation_checked_at IS NOT NULL);
GRANT UPDATE (language, translation) ON usra.inbox_items TO usra_worker;
GRANT UPDATE (translation_checked_at, translation_checked_by_user_id) ON usra.inbox_items TO usra_app;

-- PR6: a simple page -------------------------------------------------------------
-- Only the person themself can make one, for their own phone. Whoever holds it can answer requests
-- about that person, so it opens nothing else, runs out, and can be turned off.
CREATE TABLE usra.simple_links (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES usra.users (id),
  household_id  uuid NOT NULL REFERENCES usra.households (id),
  token_sha256  bytea NOT NULL UNIQUE CHECK (octet_length(token_sha256) = 32),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '90 days',
  revoked_at    timestamptz
);
CREATE UNIQUE INDEX simple_links_one_active ON usra.simple_links (user_id) WHERE revoked_at IS NULL;
ALTER TABLE usra.simple_links ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY simple_links_own ON usra.simple_links FOR ALL
  USING (user_id = usra.current_user_id())
  WITH CHECK (user_id = usra.current_user_id() AND household_id IN (SELECT usra.my_household_ids()));
GRANT SELECT ON usra.simple_links TO usra_app;
GRANT INSERT (user_id, household_id, token_sha256) ON usra.simple_links TO usra_app;
GRANT UPDATE (revoked_at) ON usra.simple_links TO usra_app;

-- OP1, OP2: a person at Usra -------------------------------------------------------
-- Operators have no row-level access to any family. They reach a task only through the functions
-- below, only after the family asked for help with it, and only what the request itself discloses.
CREATE TABLE usra.operators (
  user_id  uuid PRIMARY KEY REFERENCES usra.users (id),
  active   boolean NOT NULL DEFAULT true
);
ALTER TABLE usra.operators ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;   -- no policy: functions only

CREATE TABLE usra.task_handovers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL,
  person_id           uuid NOT NULL,
  task_id             uuid NOT NULL,
  note                text CHECK (char_length(note) BETWEEN 1 AND 500),
  asked_by_user_id    uuid NOT NULL REFERENCES usra.users (id),
  asked_at            timestamptz NOT NULL DEFAULT now(),
  claimed_by_user_id  uuid REFERENCES usra.operators (user_id),
  claimed_at          timestamptz,
  closed_at           timestamptz,
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, task_id) REFERENCES usra.tasks (household_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX task_handovers_one_open ON usra.task_handovers (task_id) WHERE closed_at IS NULL;
ALTER TABLE usra.task_handovers ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY task_handovers_select ON usra.task_handovers FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('request_actions')) OR person_id IN (SELECT usra.my_person_ids('view_passport')));
CREATE POLICY task_handovers_insert ON usra.task_handovers FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('request_actions')) AND asked_by_user_id = usra.current_user_id()
              AND EXISTS (SELECT 1 FROM usra.tasks t WHERE t.id = task_id AND t.person_id = task_handovers.person_id));
CREATE POLICY task_handovers_close ON usra.task_handovers FOR UPDATE
  USING (closed_at IS NULL AND person_id IN (SELECT usra.my_person_ids('request_actions')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('request_actions')));
GRANT SELECT ON usra.task_handovers TO usra_app;
GRANT INSERT (household_id, person_id, task_id, note, asked_by_user_id) ON usra.task_handovers TO usra_app;
GRANT UPDATE (closed_at) ON usra.task_handovers TO usra_app;

-- Seeing more than the request discloses: a written reason, 15 minutes, and a line the family sees.
CREATE TABLE usra.ops_access (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handover_id  uuid NOT NULL REFERENCES usra.task_handovers (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES usra.operators (user_id),
  reason       text NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 300),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);
CREATE INDEX ops_access_handover_idx ON usra.ops_access (handover_id);
ALTER TABLE usra.ops_access ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;  -- no policy: functions only

GRANT SELECT, INSERT, UPDATE, DELETE ON usra.standing_orders, usra.forms, usra.simple_links, usra.operators, usra.task_handovers, usra.ops_access TO usra_ops;

-- =============================================================================
-- Functions owned by usra_authz
-- =============================================================================
GRANT SELECT ON usra.simple_links, usra.operators, usra.counterparties, usra.counterparty_slots, usra.conversation_turns, usra.actions TO usra_authz;
GRANT INSERT ON usra.actions, usra.conversation_turns, usra.ops_access TO usra_authz;
GRANT SELECT ON usra.task_handovers, usra.ops_access TO usra_authz;
GRANT UPDATE (claimed_by_user_id, claimed_at, closed_at) ON usra.task_handovers TO usra_authz;
GRANT UPDATE (status, updated_at) ON usra.tasks TO usra_authz;
GRANT CREATE ON SCHEMA usra TO usra_authz;
SET LOCAL ROLE usra_authz;

-- The demo's operator can sign in with the code on screen, like the two demo family members (0012).
CREATE OR REPLACE FUNCTION usra.is_demo_address(p_email text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$ SELECT lower(p_email) IN ('sara@usra-demo.test', 'mama@usra-demo.test', 'operator@usra-demo.test') $$;

-- Whose simple page this is. The server then acts as that person, with their own rights.
CREATE FUNCTION usra.simple_link_user(p_token_sha256 bytea) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT l.user_id FROM usra.simple_links l JOIN usra.users u ON u.id = l.user_id AND u.deleted_at IS NULL
  WHERE l.token_sha256 = p_token_sha256 AND l.revoked_at IS NULL AND l.expires_at > now()
$$;

CREATE FUNCTION usra.is_operator() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$ SELECT EXISTS (SELECT 1 FROM usra.operators o WHERE o.user_id = usra.current_user_id() AND o.active) $$;

-- The queue: enough to choose what to help with, and no more.
CREATE FUNCTION usra.ops_queue()
RETURNS TABLE (id uuid, title text, person_name text, note text, asked_at timestamptz, mine boolean, claimed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT h.id, t.title, p.display_name, h.note, h.asked_at, coalesce(h.claimed_by_user_id = usra.current_user_id(), false), h.claimed_at IS NOT NULL
  FROM usra.task_handovers h JOIN usra.tasks t ON t.id = h.task_id JOIN usra.persons p ON p.id = h.person_id
  WHERE usra.is_operator() AND h.closed_at IS NULL AND t.status IN ('open', 'waiting') ORDER BY h.asked_at
$$;

CREATE FUNCTION usra.ops_audit(p_handover usra.task_handovers, p_action text, p_details jsonb) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id, details)
  VALUES (p_handover.household_id, 'ops', usra.current_user_id(), p_handover.person_id, p_action, 'task', p_handover.task_id::text, p_details)
$$;

-- The open request this operator has taken on. Everything below goes through it.
CREATE FUNCTION usra.ops_mine(p_handover uuid) RETURNS usra.task_handovers
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v usra.task_handovers;
BEGIN
  SELECT h.* INTO v FROM usra.task_handovers h
  WHERE h.id = p_handover AND h.closed_at IS NULL AND h.claimed_by_user_id = usra.current_user_id() AND usra.is_operator() FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not your request'; END IF;
  RETURN v;
END $$;

CREATE FUNCTION usra.ops_claim(p_handover uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v usra.task_handovers;
BEGIN
  IF NOT usra.is_operator() THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not an operator'; END IF;
  UPDATE usra.task_handovers h SET claimed_by_user_id = usra.current_user_id(), claimed_at = now()
  WHERE h.id = p_handover AND h.closed_at IS NULL AND h.claimed_by_user_id IS NULL RETURNING h.* INTO v;
  IF v.id IS NULL THEN RETURN false; END IF;
  PERFORM usra.ops_audit(v, 'ops.claimed', '{}');
  RETURN true;
END $$;

-- What the operator sees: the task, what was sent and answered, and what it shared, in words.
-- The values themselves (date of birth, card number) come only with a reason, for 15 minutes.
CREATE FUNCTION usra.ops_open(p_handover uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v usra.task_handovers := usra.ops_mine(p_handover); a usra.actions; v_until timestamptz;
BEGIN
  SELECT x.* INTO a FROM usra.actions x WHERE x.task_id = v.task_id ORDER BY x.created_at DESC LIMIT 1;
  SELECT max(o.expires_at) INTO v_until FROM usra.ops_access o WHERE o.handover_id = v.id AND o.user_id = usra.current_user_id() AND o.expires_at > now();
  RETURN (SELECT jsonb_build_object(
    'id', v.id, 'title', t.title, 'kind', t.kind, 'need', t.need, 'personName', p.display_name, 'note', v.note, 'askedAt', v.asked_at,
    'state', a.state, 'problem', a.result->>'problem', 'clinic', c.name, 'discloses', coalesce(to_jsonb(a.discloses), '[]'),
    'canPropose', coalesce(t.kind = 'booking' AND t.status = 'open' AND a.kind = 'book' AND a.state IN ('needs_family', 'failed', 'declined'), false),
    'exchange', (SELECT coalesce(jsonb_agg(jsonb_build_object('direction', m.direction, 'text', m.content, 'at', m.created_at) ORDER BY m.id), '[]')
                 FROM usra.conversation_turns m JOIN usra.actions x ON x.id = m.action_id WHERE x.task_id = v.task_id),
    'times', (SELECT coalesce(jsonb_agg(jsonb_build_object('slotId', s.id, 'clinic', s.name, 'startsAt', s.starts_at) ORDER BY s.starts_at), '[]') FROM (
                SELECT f.id, k.name, f.starts_at, row_number() OVER (PARTITION BY k.id ORDER BY f.starts_at) AS n
                FROM usra.counterparty_slots f JOIN usra.counterparties k ON k.id = f.counterparty_id
                WHERE k.kind = c.kind AND k.channel = 'online_booking' AND f.taken_at IS NULL AND f.starts_at BETWEEN now() + interval '2 hours' AND now() + interval '21 days') s
              WHERE s.n <= 4),
    'private', CASE WHEN v_until IS NULL THEN NULL ELSE jsonb_build_object('until', v_until, 'dateOfBirth', a.payload#>>'{for,date_of_birth}',
                 'insurer', a.payload#>>'{insurance,insurer}', 'memberNumber', a.payload#>>'{insurance,member_number}') END)
  FROM usra.tasks t JOIN usra.persons p ON p.id = v.person_id LEFT JOIN usra.counterparties c ON c.id = a.counterparty_id WHERE t.id = v.task_id);
END $$;

CREATE FUNCTION usra.ops_break_glass(p_handover uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v usra.task_handovers := usra.ops_mine(p_handover);
BEGIN
  INSERT INTO usra.ops_access (handover_id, user_id, reason) VALUES (v.id, usra.current_user_id(), p_reason);
  PERFORM usra.ops_audit(v, 'ops.opened_details', jsonb_build_object('reason', p_reason));
END $$;

-- The operator can suggest, never approve: this drafts a new request that waits for the family.
-- It shares what the family already agreed to share for this task, so the wording is carried over.
CREATE FUNCTION usra.ops_propose(p_handover uuid, p_slot uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v usra.task_handovers := usra.ops_mine(p_handover); a usra.actions; s record; v_id uuid; v_said text; v_who text;
BEGIN
  SELECT x.* INTO a FROM usra.actions x JOIN usra.tasks t ON t.id = x.task_id
  WHERE x.task_id = v.task_id AND t.kind = 'booking' AND t.status = 'open' ORDER BY x.created_at DESC LIMIT 1;
  IF a.id IS NULL OR a.kind <> 'book' OR a.state NOT IN ('needs_family', 'failed', 'declined') THEN RETURN NULL; END IF;
  SELECT f.id, f.starts_at, k.id AS cid, k.name, k.channel INTO s FROM usra.counterparty_slots f JOIN usra.counterparties k ON k.id = f.counterparty_id
  WHERE f.id = p_slot AND f.taken_at IS NULL AND f.starts_at > now() AND k.channel = 'online_booking'
    AND k.kind = (SELECT c.kind FROM usra.counterparties c WHERE c.id = a.counterparty_id);
  IF s.id IS NULL THEN RETURN NULL; END IF;
  v_said := to_char(s.starts_at AT TIME ZONE 'Asia/Qatar', 'Dy FMDD Mon, FMHH12:MI am');
  SELECT u.display_name INTO v_who FROM usra.users u WHERE u.id = usra.current_user_id();
  INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, payload, discloses, purpose, created_at)
  VALUES (a.household_id, a.person_id, a.task_id, s.cid, s.channel, 'book',
          (a.payload - 'agreed' - 'price') || jsonb_build_object('to', s.cid, 'slot_id', s.id, 'starts_at', to_jsonb(s.starts_at), 'suggested_by', v_who),
          a.discloses, left(v_who || ' at Usra found another time. Book ' || lower(a.payload->>'need') || ' at ' || replace(s.name, ' (demo)', '') || ', ' || v_said || '.', 300), clock_timestamp())
  RETURNING id INTO v_id;
  INSERT INTO usra.conversation_turns (household_id, action_id, direction, content)
  VALUES (a.household_id, v_id, 'note', v_who || ' at Usra suggested ' || replace(s.name, ' (demo)', '') || ', ' || v_said || '. Nothing is booked until you say yes.');
  UPDATE usra.task_handovers SET closed_at = now() WHERE id = v.id;
  UPDATE usra.tasks SET updated_at = now() WHERE id = v.task_id;
  PERFORM usra.ops_audit(v, 'ops.suggested', jsonb_build_object('action_id', v_id));
  RETURN v_id;
END $$;

-- Or write to the family and hand the task back.
CREATE FUNCTION usra.ops_reply(p_handover uuid, p_text text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v usra.task_handovers := usra.ops_mine(p_handover); v_action uuid; v_who text;
BEGIN
  SELECT x.id INTO v_action FROM usra.actions x WHERE x.task_id = v.task_id ORDER BY x.created_at DESC LIMIT 1;
  IF v_action IS NULL THEN RETURN false; END IF;
  SELECT u.display_name INTO v_who FROM usra.users u WHERE u.id = usra.current_user_id();
  INSERT INTO usra.conversation_turns (household_id, action_id, direction, content) VALUES (v.household_id, v_action, 'note', v_who || ' at Usra: ' || p_text);
  UPDATE usra.task_handovers SET closed_at = now() WHERE id = v.id;
  UPDATE usra.tasks SET updated_at = now() WHERE id = v.task_id;
  PERFORM usra.ops_audit(v, 'ops.replied', '{}');
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION usra.simple_link_user(bytea), usra.is_operator(), usra.ops_queue(), usra.ops_audit(usra.task_handovers, text, jsonb), usra.ops_mine(uuid),
  usra.ops_claim(uuid), usra.ops_open(uuid), usra.ops_break_glass(uuid, text), usra.ops_propose(uuid, uuid), usra.ops_reply(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION usra.simple_link_user(bytea), usra.is_operator(), usra.ops_queue(),
  usra.ops_claim(uuid), usra.ops_open(uuid), usra.ops_break_glass(uuid, text), usra.ops_propose(uuid, uuid), usra.ops_reply(uuid, text) TO usra_app;

RESET ROLE;
REVOKE CREATE ON SCHEMA usra FROM usra_authz;
COMMIT;
