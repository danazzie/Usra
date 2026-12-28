-- =============================================================================
-- Usra · 0003_user_stories.sql · brings the schema in line with the user
-- stories of 19 December 2026 (PostgreSQL 16)
--
-- Needs 0001_core.sql. Does not need 0002_vector.sql; either order works.
-- One transaction: a failure rolls everything back. Same admin role as 0001:
--   psql -v ON_ERROR_STOP=1 -f db/migrations/0003_user_stories.sql
--
-- Written before any production database exists: constraints are validated and
-- indexes built inside the transaction. Do not copy that for big live tables.
--
--   1  Sign-up by mobile, email or username
--   2  Family privacy: hidden contact and personal details, invitations,
--      shared plan management, no back doors to health data
--   3  Health records: field, test type, date, where each detail came from
--   4  Prevention guidance (tables only: NO medical content is seeded)
--   5  Reminders, preferences, push devices
--   6  Sharing documents with a doctor
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

GRANT CREATE ON SCHEMA usra TO usra_authz;          -- revoked again at the end
SET LOCAL ROLE usra_owner;

-- =============================================================================
-- 1. Sign-up by mobile, email or username
-- A username account still needs a mobile or email, used only for recovery.
-- Only VERIFIED contacts are unique and usable to log in, so nobody can block
-- someone else's number or address by typing it in unverified.
-- =============================================================================
ALTER TABLE usra.users
  ADD COLUMN email              text CHECK (char_length(email) <= 254 AND email = lower(email)
                                            AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  ADD COLUMN email_verified_at  timestamptz,
  ADD COLUMN username           text CHECK (username ~ '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$'),
  ADD CONSTRAINT users_username_key UNIQUE (username),
  DROP CONSTRAINT users_phone_present,
  ADD CONSTRAINT users_contact_present
    CHECK (deleted_at IS NOT NULL OR num_nonnulls(phone_e164, email) >= 1),
  DROP CONSTRAINT users_phone_e164_key;
CREATE UNIQUE INDEX users_phone_verified_key ON usra.users (phone_e164) WHERE phone_verified_at IS NOT NULL;
CREATE UNIQUE INDEX users_email_verified_key ON usra.users (email) WHERE email_verified_at IS NOT NULL;

-- A changed contact is unverified until the same statement verifies it.
CREATE FUNCTION usra.users_reset_verification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.phone_e164 IS DISTINCT FROM OLD.phone_e164 AND NEW.phone_verified_at IS NOT DISTINCT FROM OLD.phone_verified_at THEN
    NEW.phone_verified_at := NULL;
  END IF;
  IF NEW.email IS DISTINCT FROM OLD.email AND NEW.email_verified_at IS NOT DISTINCT FROM OLD.email_verified_at THEN
    NEW.email_verified_at := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_reset_verification BEFORE UPDATE OF phone_e164, email ON usra.users
  FOR EACH ROW EXECUTE FUNCTION usra.users_reset_verification();
GRANT UPDATE (email, email_verified_at, username) ON usra.users TO usra_app;

-- =============================================================================
-- 2. Family privacy
-- =============================================================================
ALTER TABLE usra.persons
  ADD COLUMN sex                text CHECK (sex IN ('female', 'male')),
  ADD COLUMN residence_country  text CHECK (residence_country ~ '^[A-Z]{2}$');
GRANT UPDATE (sex, residence_country) ON usra.persons TO usra_app;

-- Other members may see WHO is in the plan, not their contact or personal
-- details. RLS works on rows, so these columns are closed to the app and the
-- worker; my_account() and person_basics() return them to whoever may see
-- them. SELECT * on these two tables therefore fails for both roles.
REVOKE SELECT ON usra.users, usra.persons FROM usra_app, usra_worker;
GRANT SELECT (id, display_name, locale, created_at, updated_at, deleted_at) ON usra.users TO usra_app, usra_worker;
GRANT SELECT (id, household_id, user_id, managed_by_user_id, display_name, relationship, is_minor,
              archived_at, created_by_user_id, created_at, updated_at) ON usra.persons TO usra_app, usra_worker;

-- You can only create profiles you control: your own, or one you manage.
-- Any member may (a sibling adds their own child); plan limits still apply.
DROP POLICY persons_insert ON usra.persons;
CREATE POLICY persons_insert ON usra.persons FOR INSERT WITH CHECK (
  household_id IN (SELECT usra.my_household_ids())
  AND created_by_user_id = usra.current_user_id()
  AND coalesce(user_id, managed_by_user_id) = usra.current_user_id());

-- Was: plan managers could also edit any managed profile, including its
-- managed_by_user_id, and so make themselves a child's guardian.
DROP POLICY persons_update ON usra.persons;
CREATE POLICY persons_update ON usra.persons FOR UPDATE
  USING (id IN (SELECT usra.my_administered_person_ids()))
  WITH CHECK (id IN (SELECT usra.my_administered_person_ids()));

-- Was: plan managers saw every member's events. Now: plan-level events only.
DROP POLICY audit_events_select ON usra.audit_events;
CREATE POLICY audit_events_select ON usra.audit_events FOR SELECT USING (
  (person_id IS NULL AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])))
  OR person_id IN (SELECT usra.my_administered_person_ids())
  OR actor_user_id = usra.current_user_id());

-- Co-managers manage the plan like the person who started it. 'owner' only
-- marks who started it; that membership cannot be removed or demoted here.
DROP POLICY households_update ON usra.households;
CREATE POLICY households_update ON usra.households FOR UPDATE
  USING (id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])))
  WITH CHECK (id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])));
DROP POLICY household_members_update ON usra.household_members;
CREATE POLICY household_members_update ON usra.household_members FOR UPDATE
  USING (role <> 'owner' AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])))
  WITH CHECK (role <> 'owner' AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])));
DROP POLICY household_members_delete ON usra.household_members;
CREATE POLICY household_members_delete ON usra.household_members FOR DELETE
  USING (role <> 'owner' AND (user_id = usra.current_user_id()
                              OR household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager']))));
-- Six profiles: whoever started the plan plus up to five co-managers.
UPDATE usra.plans SET max_co_managers = 5 WHERE code = 'family';

-- Nobody joins without saying yes: the app can no longer insert members, only
-- accept_household_invitation() can, acting as the person invited.
DROP POLICY household_members_insert ON usra.household_members;
REVOKE INSERT ON usra.household_members FROM usra_app;

CREATE TABLE usra.household_invitations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id         uuid NOT NULL REFERENCES usra.households (id) ON DELETE CASCADE,
  role                 text NOT NULL DEFAULT 'member' CHECK (role IN ('co_manager', 'member')),
  invitee_label        text CHECK (char_length(invitee_label) BETWEEN 1 AND 100),   -- "Mama"; not an identity
  token_sha256         bytea NOT NULL CHECK (octet_length(token_sha256) = 32),
  invited_by_user_id   uuid NOT NULL REFERENCES usra.users (id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL,
  accepted_at          timestamptz,
  accepted_by_user_id  uuid REFERENCES usra.users (id),
  cancelled_at         timestamptz,
  CONSTRAINT household_invitations_token_key UNIQUE (token_sha256),
  CONSTRAINT household_invitations_accepted_pair CHECK ((accepted_at IS NULL) = (accepted_by_user_id IS NULL)),
  CONSTRAINT household_invitations_one_outcome CHECK (num_nonnulls(accepted_at, cancelled_at) <= 1),
  CONSTRAINT household_invitations_lifetime CHECK (expires_at > created_at AND expires_at - created_at <= interval '30 days')
);
CREATE INDEX household_invitations_household_idx ON usra.household_invitations (household_id);
ALTER TABLE usra.household_invitations ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY household_invitations_select ON usra.household_invitations FOR SELECT
  USING (household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])));
CREATE POLICY household_invitations_insert ON usra.household_invitations FOR INSERT WITH CHECK (
  household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager']))
  AND invited_by_user_id = usra.current_user_id()
  AND accepted_at IS NULL AND cancelled_at IS NULL);
CREATE POLICY household_invitations_cancel ON usra.household_invitations FOR UPDATE
  USING (accepted_at IS NULL AND household_id IN (SELECT usra.my_household_ids(ARRAY['owner', 'co_manager'])))
  WITH CHECK (cancelled_at IS NOT NULL);
GRANT SELECT, INSERT, UPDATE (cancelled_at) ON usra.household_invitations TO usra_app;

-- =============================================================================
-- 3. Health records
-- =============================================================================
-- Public reference lists (no RLS). Add rows to extend; no migration of code.
CREATE TABLE usra.medical_fields (
  code          text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{1,39}$'),
  display_name  text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60)
);
CREATE TABLE usra.result_types (
  code          text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{1,39}$'),
  display_name  text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60)
);
INSERT INTO usra.medical_fields (code, display_name) VALUES
  ('general', 'General practice'), ('cardiology', 'Heart'), ('dentistry', 'Dental'),
  ('dermatology', 'Skin'), ('ear_nose_throat', 'Ear, nose and throat'), ('endocrinology', 'Hormones and diabetes'),
  ('gastroenterology', 'Digestive system'), ('gynaecology', 'Gynaecology'), ('mental_health', 'Mental health'),
  ('neurology', 'Brain and nerves'), ('ophthalmology', 'Eyes'), ('orthopaedics', 'Bones and joints'),
  ('paediatrics', 'Children'), ('physiotherapy', 'Physiotherapy'), ('urology', 'Urology'), ('other', 'Other');
INSERT INTO usra.result_types (code, display_name) VALUES
  ('blood_test', 'Blood tests'), ('imaging', 'Ultrasounds, X-rays and scans'), ('urine_stool_test', 'Urine and stool tests'),
  ('heart_test', 'Heart tests'), ('eye_test', 'Eye tests'), ('hearing_test', 'Hearing tests'),
  ('tissue_test', 'Biopsies and smears'), ('other', 'Other tests');

-- What a guidance rule or a recorded vaccination/check-up is about. Filled by
-- ops together with the approved guidance.
CREATE TABLE usra.prevention_items (
  code          text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,59}$'),
  kind          text NOT NULL CHECK (kind IN ('vaccine', 'check_up')),
  display_name  text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 100)
);
GRANT SELECT ON usra.medical_fields, usra.result_types, usra.prevention_items TO usra_app, usra_worker, usra_authz;

ALTER TABLE usra.inbox_items
  ADD COLUMN title            text CHECK (char_length(title) BETWEEN 1 AND 200),
  ADD COLUMN medical_field    text REFERENCES usra.medical_fields (code),
  ADD COLUMN document_date    date,                  -- date of the visit or test, not of the upload
  ADD COLUMN file_deleted_at  timestamptz;           -- voice audio is deleted once the result is confirmed
GRANT UPDATE (title, medical_field, document_date, file_deleted_at) ON usra.inbox_items TO usra_app, usra_worker;

-- New kinds. "No known allergies" is an 'allergy' row with {"none_known": true};
-- no row at all means "not recorded yet". The two must never look the same.
-- medical_field, result_type, prevention_code and occurred_on on a draft are
-- suggestions; the person confirms them in the same review.
ALTER TABLE usra.extracted_items
  ADD COLUMN medical_field    text REFERENCES usra.medical_fields (code),
  ADD COLUMN result_type      text REFERENCES usra.result_types (code),
  ADD COLUMN prevention_code  text REFERENCES usra.prevention_items (code),
  ADD COLUMN occurred_on      date,
  DROP CONSTRAINT extracted_items_kind_check,
  ADD CONSTRAINT extracted_items_kind_check CHECK (kind IN (
    'medication', 'appointment', 'instruction', 'contact', 'observation', 'order', 'coverage',
    'prescription_optical', 'immunisation_record', 'referral', 'renewal',
    'allergy', 'condition', 'test_result', 'visit', 'check_up'));
GRANT UPDATE (medical_field, result_type, prevention_code, occurred_on) ON usra.extracted_items TO usra_worker;

ALTER TABLE usra.passport_facts
  ADD COLUMN origin           text NOT NULL DEFAULT 'document' CHECK (origin IN ('document', 'voice_note', 'self_entered')),
  ADD COLUMN medical_field    text REFERENCES usra.medical_fields (code),
  ADD COLUMN result_type      text REFERENCES usra.result_types (code),
  ADD COLUMN prevention_code  text REFERENCES usra.prevention_items (code),
  ADD COLUMN occurred_on      date,
  ADD COLUMN value_edited_at  timestamptz,           -- a person changed what the source said
  ALTER COLUMN extracted_item_id DROP NOT NULL,
  ADD CONSTRAINT passport_facts_origin_source CHECK ((origin = 'self_entered') = (extracted_item_id IS NULL)),
  ADD CONSTRAINT passport_facts_result_type_kind CHECK (result_type IS NULL OR kind = 'test_result'),
  ADD CONSTRAINT passport_facts_prevention_kind CHECK (prevention_code IS NULL OR kind IN ('immunisation_record', 'check_up')),
  ADD CONSTRAINT passport_facts_household_id_id_person_key UNIQUE (household_id, id, person_id),
  DROP CONSTRAINT passport_facts_kind_check,
  ADD CONSTRAINT passport_facts_kind_check CHECK (kind IN (
    'medication', 'appointment', 'instruction', 'contact', 'observation', 'order', 'coverage',
    'prescription_optical', 'immunisation_record', 'referral', 'renewal',
    'allergy', 'condition', 'test_result', 'visit', 'check_up'));
CREATE INDEX passport_facts_person_date_idx ON usra.passport_facts (person_id, occurred_on DESC);
GRANT UPDATE (medical_field, result_type, prevention_code, occurred_on) ON usra.passport_facts TO usra_app;

-- A reviewed draft stays frozen, including the new suggestions.
CREATE OR REPLACE FUNCTION usra.extracted_items_freeze_reviewed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.review_status <> 'pending'
     AND (NEW.kind, NEW.payload, NEW.source_page, NEW.source_quote, NEW.confidence, NEW.flags, NEW.inbox_item_id,
          NEW.medical_field, NEW.result_type, NEW.prevention_code, NEW.occurred_on)
         IS DISTINCT FROM
         (OLD.kind, OLD.payload, OLD.source_page, OLD.source_quote, OLD.confidence, OLD.flags, OLD.inbox_item_id,
          OLD.medical_field, OLD.result_type, OLD.prevention_code, OLD.occurred_on) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ006', MESSAGE = 'a reviewed extracted item cannot be edited';
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE usra.supplies
  ADD COLUMN expires_on date,
  ADD CONSTRAINT supplies_household_id_id_person_key UNIQUE (household_id, id, person_id);
CREATE INDEX supplies_expires_idx ON usra.supplies (expires_on) WHERE status = 'active' AND expires_on IS NOT NULL;
GRANT UPDATE (expires_on) ON usra.supplies TO usra_app;
ALTER TABLE usra.timeline_events ADD CONSTRAINT timeline_events_household_id_id_person_key UNIQUE (household_id, id, person_id);
ALTER TABLE usra.coverages       ADD CONSTRAINT coverages_household_id_id_person_key       UNIQUE (household_id, id, person_id);

-- =============================================================================
-- 4. Prevention guidance. Curated by ops, approved by a named clinician.
-- No rules are inserted here: medical content must come from the official
-- schedule and be signed off first. With no approved rule, Usra stays silent.
-- =============================================================================
CREATE TABLE usra.guidance_rules (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code      text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  kind              text NOT NULL CHECK (kind IN ('vaccine', 'booster', 'check_up')),
  prevention_code   text NOT NULL REFERENCES usra.prevention_items (code),
  version           integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  title             text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description       text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 600),   -- shown word for word
  source_name       text NOT NULL CHECK (char_length(source_name) BETWEEN 1 AND 150),
  source_url        text NOT NULL CHECK (source_url ~ '^https://' AND char_length(source_url) <= 500),
  sex               text CHECK (sex IN ('female', 'male')),                 -- NULL = everyone
  from_age_months   integer NOT NULL CHECK (from_age_months BETWEEN 0 AND 1440),   -- inclusive
  until_age_months  integer CHECK (until_age_months > from_age_months),            -- exclusive; NULL = no upper age
  interval_months   integer CHECK (interval_months BETWEEN 1 AND 600),             -- since the last recorded one
  effective_from    date NOT NULL,
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'retired')),
  approved_by       text CHECK (char_length(approved_by) BETWEEN 3 AND 200),       -- clinician's name and role
  approved_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT guidance_rules_version_key UNIQUE (country_code, kind, prevention_code, from_age_months, version),
  CONSTRAINT guidance_rules_signed_off CHECK (status = 'draft' OR num_nonnulls(approved_by, approved_at) = 2),
  CONSTRAINT guidance_rules_booster_interval CHECK (kind <> 'booster' OR interval_months IS NOT NULL)
);
CREATE INDEX guidance_rules_active_idx ON usra.guidance_rules (country_code) WHERE status = 'approved';

-- An approved rule can only be retired; a change is a new version.
CREATE FUNCTION usra.guidance_rules_freeze_approved() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'draft' THEN RETURN NEW; END IF;
  IF OLD.status = 'approved' AND NEW.status = 'retired'
     AND to_jsonb(NEW) - 'status' = to_jsonb(OLD) - 'status' THEN RETURN NEW; END IF;
  RAISE EXCEPTION USING ERRCODE = 'UQ008', MESSAGE = 'approved guidance can only be retired; add a new version';
END $$;
CREATE TRIGGER guidance_rules_freeze BEFORE UPDATE ON usra.guidance_rules
  FOR EACH ROW EXECUTE FUNCTION usra.guidance_rules_freeze_approved();
ALTER TABLE usra.guidance_rules ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY guidance_rules_published ON usra.guidance_rules FOR SELECT USING (status <> 'draft');
GRANT SELECT ON usra.guidance_rules TO usra_app, usra_worker;

-- =============================================================================
-- 5. Reminders. A row points at what it is about and carries NO free text: the
-- app shows the linked appointment, supply, policy or approved rule.
--   scheduled -> sent -> acknowledged                 "Got it"
--                sent -> scheduled (later remind_at)  "Remind me closer to the time"
-- =============================================================================
CREATE TABLE usra.reminders (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id          uuid NOT NULL,
  person_id             uuid NOT NULL,
  kind                  text NOT NULL CHECK (kind IN ('appointment', 'refill', 'expiry', 'renewal', 'vaccine', 'booster', 'check_up')),
  timeline_event_id     uuid,
  supply_id             uuid,
  coverage_id           uuid,
  guidance_rule_id      uuid REFERENCES usra.guidance_rules (id),
  passport_fact_id      uuid,                        -- the last dose or check-up the date was counted from
  due_on                date NOT NULL,
  remind_at             timestamptz NOT NULL,
  status                text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'sent', 'acknowledged', 'cancelled')),
  snooze_count          integer NOT NULL DEFAULT 0 CHECK (snooze_count >= 0),
  sent_at               timestamptz,
  acknowledged_at       timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reminders_source_matches_kind CHECK (
    num_nonnulls(timeline_event_id, supply_id, coverage_id, guidance_rule_id) = 1
    AND CASE kind WHEN 'appointment' THEN timeline_event_id IS NOT NULL
                  WHEN 'refill'      THEN supply_id IS NOT NULL
                  WHEN 'expiry'      THEN supply_id IS NOT NULL
                  WHEN 'renewal'     THEN coverage_id IS NOT NULL
                  ELSE guidance_rule_id IS NOT NULL END
    AND (passport_fact_id IS NULL OR kind IN ('booster', 'check_up'))),
  CONSTRAINT reminders_once UNIQUE NULLS NOT DISTINCT
    (person_id, kind, due_on, timeline_event_id, supply_id, coverage_id, guidance_rule_id, passport_fact_id),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id),
  FOREIGN KEY (household_id, timeline_event_id, person_id) REFERENCES usra.timeline_events (household_id, id, person_id) ON DELETE CASCADE,
  FOREIGN KEY (household_id, supply_id, person_id)         REFERENCES usra.supplies        (household_id, id, person_id) ON DELETE CASCADE,
  FOREIGN KEY (household_id, coverage_id, person_id)       REFERENCES usra.coverages       (household_id, id, person_id) ON DELETE CASCADE,
  FOREIGN KEY (household_id, passport_fact_id, person_id)  REFERENCES usra.passport_facts  (household_id, id, person_id) ON DELETE CASCADE
);
CREATE INDEX reminders_due_idx      ON usra.reminders (remind_at) WHERE status = 'scheduled';
CREATE INDEX reminders_event_idx    ON usra.reminders (timeline_event_id) WHERE timeline_event_id IS NOT NULL;
CREATE INDEX reminders_supply_idx   ON usra.reminders (supply_id)         WHERE supply_id IS NOT NULL;
CREATE INDEX reminders_coverage_idx ON usra.reminders (coverage_id)       WHERE coverage_id IS NOT NULL;
CREATE INDEX reminders_rule_idx     ON usra.reminders (guidance_rule_id)  WHERE guidance_rule_id IS NOT NULL;
CREATE INDEX reminders_fact_idx     ON usra.reminders (passport_fact_id)  WHERE passport_fact_id IS NOT NULL;

CREATE FUNCTION usra.reminders_check_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    IF NEW.remind_at IS DISTINCT FROM OLD.remind_at AND OLD.status <> 'scheduled' THEN
      RAISE EXCEPTION USING ERRCODE = 'UQ007', MESSAGE = 'only a scheduled reminder can be moved';
    END IF;
    RETURN NEW;
  END IF;
  IF (OLD.status, NEW.status) NOT IN (
       ('scheduled', 'sent'), ('scheduled', 'acknowledged'), ('scheduled', 'cancelled'),
       ('sent', 'acknowledged'), ('sent', 'scheduled'), ('sent', 'cancelled')) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ007',
      MESSAGE = format('invalid reminder status transition %s -> %s', OLD.status, NEW.status);
  END IF;
  IF NEW.status = 'sent' THEN NEW.sent_at := now(); END IF;
  IF NEW.status = 'acknowledged' THEN NEW.acknowledged_at := now(); END IF;
  IF NEW.status = 'scheduled' THEN
    IF NEW.remind_at <= greatest(now(), OLD.remind_at) THEN
      RAISE EXCEPTION USING ERRCODE = 'UQ007', MESSAGE = 'a snoozed reminder needs a later time';
    END IF;
    NEW.snooze_count := OLD.snooze_count + 1;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reminders_transition BEFORE UPDATE ON usra.reminders
  FOR EACH ROW EXECUTE FUNCTION usra.reminders_check_transition();
CREATE TRIGGER reminders_updated_at BEFORE UPDATE ON usra.reminders
  FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();

ALTER TABLE usra.reminders ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY reminders_select ON usra.reminders FOR SELECT
  USING (person_id IN (SELECT usra.my_person_ids('view_passport'))
         OR person_id IN (SELECT usra.my_person_ids('manage_timeline')));
CREATE POLICY reminders_insert ON usra.reminders FOR INSERT
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')));
CREATE POLICY reminders_update ON usra.reminders FOR UPDATE
  USING (person_id IN (SELECT usra.my_person_ids('manage_timeline')))
  WITH CHECK (person_id IN (SELECT usra.my_person_ids('manage_timeline')));
GRANT SELECT ON usra.reminders TO usra_app, usra_worker;
-- The worker schedules; only a person answers. It marks rows through
-- mark_reminder(), which cannot acknowledge or snooze.
GRANT INSERT (id, household_id, person_id, kind, timeline_event_id, supply_id, coverage_id,
              guidance_rule_id, passport_fact_id, due_on, remind_at) ON usra.reminders TO usra_app, usra_worker;
GRANT UPDATE (status, remind_at) ON usra.reminders TO usra_app;

-- No row = on, at the app's default lead time.
CREATE TABLE usra.reminder_preferences (
  user_id     uuid NOT NULL REFERENCES usra.users (id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('appointment', 'refill', 'expiry', 'renewal', 'vaccine', 'booster', 'check_up')),
  enabled     boolean NOT NULL DEFAULT true,
  lead_days   smallint CHECK (lead_days BETWEEN 0 AND 90),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);
CREATE TRIGGER reminder_preferences_updated_at BEFORE UPDATE ON usra.reminder_preferences
  FOR EACH ROW EXECUTE FUNCTION usra.set_updated_at();
CREATE TABLE usra.push_devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES usra.users (id) ON DELETE CASCADE,
  platform      text NOT NULL CHECK (platform IN ('ios', 'android')),
  push_token    text NOT NULL CHECK (char_length(push_token) BETWEEN 10 AND 500),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT push_devices_token_key UNIQUE (push_token)
);
CREATE INDEX push_devices_user_idx ON usra.push_devices (user_id);
ALTER TABLE usra.reminder_preferences ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.push_devices         ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY reminder_preferences_own ON usra.reminder_preferences FOR ALL
  USING (user_id = usra.current_user_id()) WITH CHECK (user_id = usra.current_user_id());
CREATE POLICY push_devices_own ON usra.push_devices FOR ALL
  USING (user_id = usra.current_user_id()) WITH CHECK (user_id = usra.current_user_id());
GRANT SELECT ON usra.reminder_preferences, usra.push_devices TO usra_app, usra_worker;
GRANT INSERT, UPDATE (enabled, lead_days) ON usra.reminder_preferences TO usra_app;
GRANT DELETE ON usra.push_devices TO usra_app;      -- added through register_push_device()

-- =============================================================================
-- 6. Sharing documents with a doctor, by QR code or emailed link
-- Only the token's hash is stored. Every opening is written to audit_events.
-- =============================================================================
CREATE TABLE usra.document_shares (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id        uuid NOT NULL,
  person_id           uuid NOT NULL,
  recipient_label     text CHECK (char_length(recipient_label) BETWEEN 1 AND 150),   -- "Dr Hassan, Al Nakheel"
  token_sha256        bytea NOT NULL CHECK (octet_length(token_sha256) = 32),
  created_by_user_id  uuid NOT NULL REFERENCES usra.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,
  revoked_at          timestamptz,
  revoked_by_user_id  uuid REFERENCES usra.users (id),
  CONSTRAINT document_shares_token_key UNIQUE (token_sha256),
  CONSTRAINT document_shares_household_id_id_key UNIQUE (household_id, id),
  CONSTRAINT document_shares_revoked_pair CHECK ((revoked_at IS NULL) = (revoked_by_user_id IS NULL)),
  -- Outer limit only; the app picks the real, shorter time (open decision).
  CONSTRAINT document_shares_lifetime CHECK (expires_at > created_at AND expires_at - created_at <= interval '30 days'),
  FOREIGN KEY (household_id, person_id) REFERENCES usra.persons (household_id, id)
);
CREATE INDEX document_shares_person_idx ON usra.document_shares (person_id);
CREATE TABLE usra.document_share_items (
  household_id   uuid NOT NULL,
  share_id       uuid NOT NULL,
  inbox_item_id  uuid NOT NULL,
  PRIMARY KEY (share_id, inbox_item_id),
  FOREIGN KEY (household_id, share_id)      REFERENCES usra.document_shares (household_id, id) ON DELETE CASCADE,
  FOREIGN KEY (household_id, inbox_item_id) REFERENCES usra.inbox_items     (household_id, id) ON DELETE CASCADE
);
CREATE INDEX document_share_items_inbox_idx ON usra.document_share_items (inbox_item_id);

CREATE FUNCTION usra.document_shares_only_revoke() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL
     OR to_jsonb(NEW) - ARRAY['revoked_at', 'revoked_by_user_id'] <> to_jsonb(OLD) - ARRAY['revoked_at', 'revoked_by_user_id'] THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ005', MESSAGE = 'a share can only be cancelled, once';
  END IF;
  IF NEW.revoked_at IS NOT NULL THEN NEW.revoked_at := now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER document_shares_only_revoke BEFORE UPDATE ON usra.document_shares
  FOR EACH ROW EXECUTE FUNCTION usra.document_shares_only_revoke();

ALTER TABLE usra.document_shares      ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE usra.document_share_items ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
-- Only the person, or who manages their profile, shares. A grant is not enough.
CREATE POLICY document_shares_select ON usra.document_shares FOR SELECT
  USING (person_id IN (SELECT usra.my_administered_person_ids()));
CREATE POLICY document_shares_insert ON usra.document_shares FOR INSERT WITH CHECK (
  person_id IN (SELECT usra.my_administered_person_ids())
  AND created_by_user_id = usra.current_user_id() AND revoked_at IS NULL);
CREATE POLICY document_shares_revoke ON usra.document_shares FOR UPDATE
  USING (person_id IN (SELECT usra.my_administered_person_ids()))
  WITH CHECK (revoked_by_user_id = usra.current_user_id());
CREATE POLICY document_share_items_select ON usra.document_share_items FOR SELECT
  USING (share_id IN (SELECT s.id FROM usra.document_shares s));
CREATE POLICY document_share_items_insert ON usra.document_share_items FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM usra.document_shares s JOIN usra.inbox_items i ON i.person_id = s.person_id
          WHERE s.id = document_share_items.share_id AND i.id = document_share_items.inbox_item_id));
GRANT SELECT, INSERT ON usra.document_shares, usra.document_share_items TO usra_app;
GRANT UPDATE (revoked_at, revoked_by_user_id) ON usra.document_shares TO usra_app;

-- =============================================================================
-- Functions owned by usra_authz (SECURITY DEFINER, pinned search_path)
-- =============================================================================
GRANT SELECT ON usra.extracted_items, usra.inbox_items, usra.passport_facts, usra.coverages, usra.guidance_rules,
                usra.reminders, usra.household_invitations, usra.document_shares, usra.document_share_items,
                usra.push_devices TO usra_authz;
GRANT UPDATE ON usra.household_invitations, usra.reminders TO usra_authz;
GRANT INSERT, UPDATE ON usra.push_devices TO usra_authz;
GRANT INSERT ON usra.audit_events TO usra_authz;

SET LOCAL ROLE usra_authz;

-- Your own login details.
CREATE FUNCTION usra.my_account()
RETURNS TABLE (id uuid, phone_e164 text, phone_verified_at timestamptz, email text, email_verified_at timestamptz,
               username text, display_name text, locale text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT u.id, u.phone_e164, u.phone_verified_at, u.email, u.email_verified_at, u.username, u.display_name, u.locale
  FROM usra.users u WHERE u.id = usra.current_user_id() AND u.deleted_at IS NULL
$$;

-- Birth date, sex and country of the people whose record you may open.
CREATE FUNCTION usra.person_basics()
RETURNS TABLE (person_id uuid, date_of_birth date, sex text, residence_country text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT p.id, p.date_of_birth, p.sex, p.residence_country
  FROM usra.persons p WHERE p.id IN (SELECT usra.my_person_ids('view_passport'))
$$;

-- Pre-login lookups: verified contacts only.
CREATE OR REPLACE FUNCTION usra.auth_find_user_by_phone(p_phone_e164 text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$ SELECT u.id FROM usra.users u
      WHERE u.phone_e164 = p_phone_e164 AND u.phone_verified_at IS NOT NULL AND u.deleted_at IS NULL $$;
CREATE FUNCTION usra.auth_find_user_by_email(p_email text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$ SELECT u.id FROM usra.users u
      WHERE u.email = lower(p_email) AND u.email_verified_at IS NOT NULL AND u.deleted_at IS NULL $$;
-- Finds the account to ask for a passkey. A username alone never logs in.
CREATE FUNCTION usra.auth_find_user_by_username(p_username text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$ SELECT u.id FROM usra.users u WHERE u.username = lower(p_username) AND u.deleted_at IS NULL $$;

-- The invited person says yes. Creates their own profile here unless they
-- already have one elsewhere. Gives the family no access to their records.
CREATE FUNCTION usra.accept_household_invitation(p_token_sha256 bytea, p_self_display_name text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_user uuid := usra.current_user_id();
  v_inv usra.household_invitations;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'app.user_id is not set';
  END IF;
  UPDATE usra.household_invitations i SET accepted_at = now(), accepted_by_user_id = v_user
  WHERE i.token_sha256 = p_token_sha256 AND i.accepted_at IS NULL AND i.cancelled_at IS NULL AND i.expires_at > now()
    AND NOT EXISTS (SELECT 1 FROM usra.household_members m WHERE m.household_id = i.household_id AND m.user_id = v_user)
  RETURNING i.* INTO v_inv;
  IF v_inv.id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ009', MESSAGE = 'this invitation cannot be used';
  END IF;
  INSERT INTO usra.household_members (household_id, user_id, role, invited_by_user_id)
  VALUES (v_inv.household_id, v_user, v_inv.role, v_inv.invited_by_user_id);
  IF p_self_display_name IS NOT NULL AND NOT EXISTS (SELECT 1 FROM usra.persons WHERE user_id = v_user) THEN
    INSERT INTO usra.persons (household_id, user_id, display_name, relationship, created_by_user_id)
    VALUES (v_inv.household_id, v_user, p_self_display_name, 'self', v_user);
  END IF;
  RETURN v_inv.household_id;
END $$;

-- Where a fact came from is worked out here, never taken from the caller.
CREATE FUNCTION usra.passport_facts_set_origin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE
  v_channel text;
  v_payload jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.value_edited_at := NULL;
    IF NEW.extracted_item_id IS NULL THEN
      NEW.origin := 'self_entered';
    ELSE
      SELECT i.source_channel, e.payload INTO v_channel, v_payload
      FROM usra.extracted_items e JOIN usra.inbox_items i ON i.id = e.inbox_item_id
      WHERE e.id = NEW.extracted_item_id;
      NEW.origin := CASE WHEN v_channel = 'voice' THEN 'voice_note' ELSE 'document' END;
      IF NEW.value IS DISTINCT FROM v_payload THEN NEW.value_edited_at := now(); END IF;
    END IF;
  ELSIF NEW.value IS DISTINCT FROM OLD.value THEN
    NEW.value_edited_at := now();
  END IF;
  RETURN NEW;
END $$;

-- THE matching rule for prevention guidance: plain dates, no model. Returns
-- the due date for one rule and one person, or no row when it does not apply
-- or when age, sex or country is missing.
CREATE FUNCTION usra.guidance_due_on(p_rule_id uuid, p_person_id uuid, p_today date)
RETURNS TABLE (due_on date, passport_fact_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT d.due_on, CASE WHEN d.counted THEN f.id END
  FROM usra.guidance_rules r
  JOIN usra.persons p ON p.id = p_person_id
  CROSS JOIN LATERAL (SELECT (p.date_of_birth + make_interval(months => r.from_age_months))::date AS eligible_on) a
  LEFT JOIN LATERAL (
    SELECT pf.id, pf.occurred_on FROM usra.passport_facts pf
    WHERE pf.person_id = p.id AND pf.status = 'active' AND pf.prevention_code = r.prevention_code
    ORDER BY pf.occurred_on DESC NULLS LAST, pf.id LIMIT 1) f ON true
  CROSS JOIN LATERAL (SELECT
    CASE WHEN f.id IS NULL AND r.kind <> 'booster' THEN a.eligible_on
         WHEN f.id IS NOT NULL AND r.kind <> 'vaccine' THEN (f.occurred_on + make_interval(months => r.interval_months))::date
    END AS due_on,
    f.id IS NOT NULL AS counted) d
  WHERE r.id = p_rule_id AND r.status = 'approved' AND r.effective_from <= p_today
    AND p.archived_at IS NULL
    AND p.residence_country = r.country_code
    AND (r.sex IS NULL OR p.sex = r.sex)
    AND p_today >= a.eligible_on
    AND (r.until_age_months IS NULL OR p_today < (p.date_of_birth + make_interval(months => r.until_age_months))::date)
    AND d.due_on IS NOT NULL
$$;

-- Safety gate in the database: a vaccine, booster or check-up reminder exists
-- only if an approved rule matches this person and gives exactly this date.
CREATE FUNCTION usra.reminders_check_guidance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
BEGIN
  IF NEW.guidance_rule_id IS NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (
       SELECT 1 FROM usra.guidance_rules r
       CROSS JOIN LATERAL usra.guidance_due_on(r.id, NEW.person_id, current_date) g
       WHERE r.id = NEW.guidance_rule_id AND r.kind = NEW.kind
         AND g.due_on = NEW.due_on AND g.passport_fact_id IS NOT DISTINCT FROM NEW.passport_fact_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ008', MESSAGE = 'no approved guidance matches this person and date';
  END IF;
  RETURN NEW;
END $$;

-- Worker sweeps: ids and whom to act as, nothing else (same pattern as 0001).
CREATE FUNCTION usra.guidance_due(p_until date, p_limit integer DEFAULT 500)
RETURNS TABLE (guidance_rule_id uuid, kind text, household_id uuid, person_id uuid, passport_fact_id uuid, due_on date, act_as_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT r.id, r.kind, p.household_id, p.id, g.passport_fact_id, g.due_on, coalesce(p.user_id, p.managed_by_user_id)
  FROM usra.guidance_rules r
  JOIN usra.persons p ON p.residence_country = r.country_code AND p.archived_at IS NULL
  CROSS JOIN LATERAL usra.guidance_due_on(r.id, p.id, current_date) g
  WHERE r.status = 'approved' AND g.due_on <= p_until
    AND NOT EXISTS (SELECT 1 FROM usra.reminders m
                    WHERE m.person_id = p.id AND m.guidance_rule_id = r.id AND m.due_on = g.due_on
                      AND m.passport_fact_id IS NOT DISTINCT FROM g.passport_fact_id)
  ORDER BY g.due_on, p.id, r.id
  LIMIT p_limit
$$;
CREATE FUNCTION usra.supplies_expiring(p_by date, p_limit integer DEFAULT 500)
RETURNS TABLE (supply_id uuid, household_id uuid, person_id uuid, act_as_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT s.id, s.household_id, s.person_id, coalesce(p.user_id, p.managed_by_user_id)
  FROM usra.supplies s JOIN usra.persons p ON p.id = s.person_id
  WHERE s.status = 'active' AND s.expires_on <= p_by
  ORDER BY s.expires_on
  LIMIT p_limit
$$;
CREATE FUNCTION usra.due_reminders(p_until timestamptz, p_limit integer DEFAULT 500)
RETURNS TABLE (reminder_id uuid, household_id uuid, person_id uuid, act_as_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT m.id, m.household_id, m.person_id, coalesce(p.user_id, p.managed_by_user_id)
  FROM usra.reminders m JOIN usra.persons p ON p.id = m.person_id
  WHERE m.status = 'scheduled' AND m.remind_at <= p_until
  ORDER BY m.remind_at
  LIMIT p_limit
$$;
-- Returns false if another worker got there first, so nothing is sent twice.
CREATE FUNCTION usra.mark_reminder(p_reminder_id uuid, p_status text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('sent', 'cancelled') THEN
    RAISE EXCEPTION USING ERRCODE = 'UQ007', MESSAGE = 'the worker can only mark a reminder sent or cancelled';
  END IF;
  UPDATE usra.reminders m SET status = p_status
  WHERE m.id = p_reminder_id AND m.status = 'scheduled'
    AND m.person_id IN (SELECT usra.my_person_ids('manage_timeline'));
  RETURN FOUND;
END $$;

-- A phone that changes hands moves its token to whoever is signed in now.
CREATE FUNCTION usra.register_push_device(p_platform text, p_push_token text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v_id uuid;
BEGIN
  IF usra.current_user_id() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'app.user_id is not set';
  END IF;
  INSERT INTO usra.push_devices AS d (user_id, platform, push_token)
  VALUES (usra.current_user_id(), p_platform, p_push_token)
  ON CONFLICT (push_token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform, last_seen_at = now()
  RETURNING d.id INTO v_id;
  RETURN v_id;
END $$;

-- The doctor's page (no login). No rows = unknown, expired or cancelled; the
-- caller cannot tell which. Each successful opening is logged for the person.
-- A document refiled to someone else drops out of the share at once.
CREATE FUNCTION usra.open_document_share(p_token_sha256 bytea)
RETURNS TABLE (person_name text, inbox_item_id uuid, title text, document_date date, content_type text, object_key text, expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
DECLARE v_share usra.document_shares;
BEGIN
  SELECT s.* INTO v_share FROM usra.document_shares s
  WHERE s.token_sha256 = p_token_sha256 AND s.revoked_at IS NULL AND s.expires_at > now();
  IF v_share.id IS NULL THEN RETURN; END IF;
  INSERT INTO usra.audit_events (household_id, actor_kind, person_id, action, object_type, object_id)
  VALUES (v_share.household_id, 'system', v_share.person_id, 'share.opened', 'document_share', v_share.id::text);
  RETURN QUERY
    SELECT p.display_name, i.id, coalesce(i.title, i.original_filename), i.document_date, i.content_type, i.object_key, v_share.expires_at
    FROM usra.document_share_items x
    JOIN usra.inbox_items i ON i.id = x.inbox_item_id AND i.person_id = v_share.person_id
    JOIN usra.persons p ON p.id = v_share.person_id
    WHERE x.share_id = v_share.id AND i.file_deleted_at IS NULL
    ORDER BY i.document_date DESC NULLS LAST, i.id;
END $$;

GRANT EXECUTE ON FUNCTION usra.passport_facts_set_origin(), usra.reminders_check_guidance() TO usra_owner;
GRANT EXECUTE ON FUNCTION usra.person_basics() TO usra_app, usra_worker;
GRANT EXECUTE ON FUNCTION usra.my_account(), usra.auth_find_user_by_email(text), usra.auth_find_user_by_username(text),
                          usra.accept_household_invitation(bytea, text), usra.register_push_device(text, text),
                          usra.open_document_share(bytea) TO usra_app;
GRANT EXECUTE ON FUNCTION usra.guidance_due(date, integer), usra.supplies_expiring(date, integer),
                          usra.due_reminders(timestamptz, integer), usra.mark_reminder(uuid, text) TO usra_worker;

RESET ROLE;
SET LOCAL ROLE usra_owner;
CREATE TRIGGER passport_facts_origin BEFORE INSERT OR UPDATE OF value ON usra.passport_facts
  FOR EACH ROW EXECUTE FUNCTION usra.passport_facts_set_origin();
CREATE TRIGGER reminders_guidance BEFORE INSERT ON usra.reminders
  FOR EACH ROW EXECUTE FUNCTION usra.reminders_check_guidance();
GRANT SELECT, INSERT, UPDATE, DELETE ON
  usra.household_invitations, usra.medical_fields, usra.result_types, usra.prevention_items, usra.guidance_rules,
  usra.reminders, usra.reminder_preferences, usra.push_devices, usra.document_shares, usra.document_share_items TO usra_ops;

-- Facts filed before this migration: label the spoken ones. usra_ops, because
-- FORCE RLS hides every row from the owner.
RESET ROLE;
SET LOCAL ROLE usra_ops;
UPDATE usra.passport_facts f SET origin = 'voice_note'
FROM usra.extracted_items e JOIN usra.inbox_items i ON i.id = e.inbox_item_id
WHERE e.id = f.extracted_item_id AND i.source_channel = 'voice';

RESET ROLE;
REVOKE CREATE ON SCHEMA usra FROM usra_authz;

COMMIT;
