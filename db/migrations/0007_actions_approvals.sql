-- =============================================================================
-- 0007 · Tasks, actions and approvals (milestone 5: AP1–5, BK2–4, MS5).
-- The Phase 2 sketch in SCHEMA.md, built for the MVP:
--   counterparties     a directory of clinics, pharmacies and opticians (ops data;
--                      FICTIONAL in the MVP: nothing here is ever contacted)
--   counterparty_slots their free times
--   tasks              something Usra is doing for a person (book a check-up)
--   actions            one step that reaches outside: book, send, call, order
--   approvals          a person's yes, bound to the exact payload by its hash
--   conversation_turns the exchange with the other side (untrusted text)
--   deliveries         an order on its way
-- Rule: an approval covers one payload. Changing an action's payload after it is
-- approved breaks the approvals foreign key, so the change is refused.
-- =============================================================================

CREATE TABLE usra.counterparties (
  id              text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{1,59}$'),
  kind            text NOT NULL CHECK (kind IN ('clinic', 'dentist', 'pharmacy', 'optician', 'hearing', 'lab')),
  name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  area            text CHECK (char_length(area) <= 80),
  channel         text NOT NULL CHECK (channel IN ('online_booking', 'whatsapp', 'phone')),
  specialties     text[] NOT NULL DEFAULT '{}',
  serves_children boolean NOT NULL DEFAULT true,
  travel_minutes  integer CHECK (travel_minutes BETWEEN 0 AND 300),   -- from the demo family's home
  networks        text[] NOT NULL DEFAULT '{}',                       -- insurer names whose network lists it
  network_checked date,                                               -- when ops last checked the list
  fictional       boolean NOT NULL DEFAULT true
);

CREATE TABLE usra.counterparty_slots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  counterparty_id  text NOT NULL REFERENCES usra.counterparties (id),
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL CHECK (ends_at > starts_at),
  taken_at         timestamptz,
  UNIQUE (counterparty_id, starts_at)
);

CREATE TABLE usra.tasks (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL,
  person_id           uuid NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('booking', 'share', 'call', 'order')),
  title               text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  need                text CHECK (char_length(need) <= 200),          -- what is being booked: "Dental check-up"
  counterparty_kind   text CHECK (counterparty_kind IN ('clinic', 'dentist', 'pharmacy', 'optician', 'hearing', 'lab')),
  due_by              date,
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting', 'done', 'stopped')),
  source_event_id     uuid,                                            -- the recommended check-up this answers
  created_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tasks_household_id_id_key UNIQUE (household_id, id),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, source_event_id) REFERENCES usra.timeline_events (household_id, id)
);

CREATE TABLE usra.actions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id     uuid NOT NULL,
  person_id        uuid NOT NULL,
  task_id          uuid NOT NULL,
  counterparty_id  text NOT NULL REFERENCES usra.counterparties (id),
  channel          text NOT NULL CHECK (channel IN ('online_booking', 'whatsapp', 'phone')),
  kind             text NOT NULL CHECK (kind IN ('book', 'send_card', 'call', 'order')),
  state            text NOT NULL DEFAULT 'awaiting_approval' CHECK (state IN (
                     'awaiting_approval', 'approved', 'waiting_reply', 'needs_family',
                     'confirmed', 'declined', 'stopped', 'failed')),
  payload          jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  payload_sha256   bytea NOT NULL,                                   -- set by trigger, never by the caller
  discloses        text[] NOT NULL DEFAULT '{}',                     -- shown to the person, word for word
  purpose          text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 300),
  scheduled_for    timestamptz,                                      -- a call waits for this time
  snoozed_until    timestamptz,                                      -- "later"
  result           jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(result) = 'object'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT actions_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT actions_household_id_id_payload_key UNIQUE (household_id, id, payload_sha256),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, task_id) REFERENCES usra.tasks (household_id, id)
);
CREATE INDEX actions_task_idx ON usra.actions (task_id);

CREATE FUNCTION usra.actions_hash_payload() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.payload_sha256 := sha256(convert_to(NEW.payload::text, 'UTF8'));
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER actions_hash_payload BEFORE INSERT OR UPDATE ON usra.actions
  FOR EACH ROW EXECUTE FUNCTION usra.actions_hash_payload();

CREATE TABLE usra.approvals (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id         uuid NOT NULL,
  person_id            uuid NOT NULL,
  action_id            uuid NOT NULL,
  payload_sha256       bytea NOT NULL,
  decision             text NOT NULL CHECK (decision IN ('approved', 'declined')),
  discloses            text[] NOT NULL DEFAULT '{}',
  approved_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approvals_one_per_payload UNIQUE (action_id, payload_sha256),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  -- The approval covers this exact payload; changing the payload later is refused.
  FOREIGN KEY (household_id, action_id, payload_sha256)
    REFERENCES usra.actions (household_id, id, payload_sha256)
);

CREATE TABLE usra.conversation_turns (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  household_id  uuid NOT NULL,
  action_id     uuid NOT NULL,
  direction     text NOT NULL CHECK (direction IN ('out', 'in', 'note')),
  content       text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 4000),   -- 'in' is untrusted
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (household_id, action_id) REFERENCES usra.actions (household_id, id)
);
CREATE INDEX conversation_turns_action_idx ON usra.conversation_turns (action_id, id);

CREATE TABLE usra.deliveries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id     uuid NOT NULL,
  person_id        uuid NOT NULL,
  counterparty_id  text NOT NULL REFERENCES usra.counterparties (id),
  title            text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  order_ref        text CHECK (char_length(order_ref) <= 40),
  address_label    text CHECK (char_length(address_label) <= 80),       -- "Mama's home", never the address
  window_start     timestamptz NOT NULL,
  window_end       timestamptz NOT NULL CHECK (window_end > window_start),
  ordered_at       timestamptz NOT NULL DEFAULT now(),
  delivered_at     timestamptz,
  problem          text CHECK (char_length(problem) <= 300),
  supply_id        uuid,
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id)
);

-- Row-level security -----------------------------------------------------------
ALTER TABLE usra.tasks              ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.actions            ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.approvals          ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.conversation_turns ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.deliveries         ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

-- Seeing a task needs the person's record; starting one needs request_actions.
CREATE POLICY tasks_select ON usra.tasks FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')) OR person_id IN (SELECT usra.my_person_ids('request_actions')));
CREATE POLICY tasks_insert ON usra.tasks FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('request_actions')) AND created_by_user_id = usra.current_user_id());
CREATE POLICY tasks_update ON usra.tasks FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('request_actions')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('request_actions')));

CREATE POLICY actions_select ON usra.actions FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')) OR person_id IN (SELECT usra.my_person_ids('request_actions')));
CREATE POLICY actions_insert ON usra.actions FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('request_actions')));
CREATE POLICY actions_update ON usra.actions FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('request_actions')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('request_actions')));

-- Only someone who may approve for this person can say yes or no.
CREATE POLICY approvals_select ON usra.approvals FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')) OR person_id IN (SELECT usra.my_person_ids('request_actions')));
CREATE POLICY approvals_insert ON usra.approvals FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('approve_actions')) AND approved_by_user_id = usra.current_user_id());

CREATE POLICY conversation_turns_select ON usra.conversation_turns FOR SELECT
  USING (action_id IN (SELECT a.id FROM usra.actions a));
CREATE POLICY conversation_turns_insert ON usra.conversation_turns FOR INSERT
  WITH CHECK (action_id IN (SELECT a.id FROM usra.actions a));

CREATE POLICY deliveries_select ON usra.deliveries FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')));
CREATE POLICY deliveries_update ON usra.deliveries FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('view_passport')));

-- Grants -------------------------------------------------------------------------
GRANT SELECT ON usra.counterparties, usra.counterparty_slots TO usra_app, usra_worker;
GRANT SELECT ON usra.tasks, usra.actions, usra.approvals, usra.conversation_turns, usra.deliveries TO usra_app, usra_worker;
-- The app: starts tasks, records decisions, stops or snoozes an action.
GRANT INSERT ON usra.tasks, usra.approvals TO usra_app;
GRANT UPDATE (status, updated_at) ON usra.tasks TO usra_app;
GRANT UPDATE (state, snoozed_until, scheduled_for) ON usra.actions TO usra_app;
-- The worker (Access Navigator drafts, Follow-through Coordinator acts and files the outcome).
GRANT INSERT ON usra.actions, usra.conversation_turns TO usra_worker;
GRANT UPDATE (state, result, scheduled_for, payload) ON usra.actions TO usra_worker;
GRANT UPDATE (status, updated_at) ON usra.tasks TO usra_worker;
GRANT UPDATE (taken_at) ON usra.counterparty_slots TO usra_worker;
GRANT UPDATE (delivered_at, problem) ON usra.deliveries TO usra_worker;
GRANT INSERT ON usra.timeline_events TO usra_worker;
GRANT UPDATE (status) ON usra.timeline_events TO usra_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON usra.counterparties, usra.counterparty_slots, usra.tasks, usra.actions,
  usra.approvals, usra.conversation_turns, usra.deliveries TO usra_ops;
