-- =============================================================================
-- Usra · tests for 0003_user_stories.sql
-- Run on its own SCRATCH database after 0001_core.sql and 0003_user_stories.sql,
-- as a superuser (independent of phase1_test.sql, so both can run in parallel):
--   psql -X -v ON_ERROR_STOP=1 -At -d <scratch_db> -f db/tests/user_stories_test.sql
-- The guidance used here is invented test data, NOT medical content.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned

-- ---------- test helpers (same as phase1_test.sql) ---------------------------
DROP SCHEMA IF EXISTS t CASCADE;
CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO PUBLIC;

CREATE FUNCTION t.ok(cond boolean, label text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', label; END IF;
  RETURN 'PASS: ' || label;
END $$;

CREATE FUNCTION t.eq(actual bigint, expected bigint, label text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAIL: % (expected %, got %)', label, expected, actual;
  END IF;
  RETURN format('PASS: %s (= %s)', label, actual);
END $$;

-- Runs p_sql in a subtransaction and requires it to fail with SQLSTATE p_state.
CREATE FUNCTION t.fails(p_sql text, p_state text, label text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_state text; v_msg text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    IF v_state = p_state THEN
      RETURN format('PASS: %s (rejected %s: %s)', label, v_state, v_msg);
    END IF;
    RAISE EXCEPTION 'FAIL: % (expected %, got %: %)', label, p_state, v_state, v_msg;
  END;
  RAISE EXCEPTION 'FAIL: % (statement succeeded, expected %)', label, p_state;
END $$;

\set A 'a0000000-0000-4000-8000-000000000001'
\set N 'a0000000-0000-4000-8000-000000000002'
\set M 'a0000000-0000-4000-8000-000000000003'
\set X 'a0000000-0000-4000-8000-000000000004'

\echo '== 1. sign-up by mobile, email or username =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.users (id, phone_e164, phone_verified_at, display_name) VALUES (:'A', '+97455500001', now(), 'Ahmed');
SELECT usra.create_household('Ahmed family', 'QA', 'Ahmed') AS hh \gset
SELECT id AS p_a FROM usra.persons WHERE user_id = :'A' \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
INSERT INTO usra.users (id, email, email_verified_at, display_name) VALUES (:'N', 'noor@example.test', now(), 'Noor');
SELECT 'PASS: sign-up with email only';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.fails(format($q$INSERT INTO usra.users (id, username) VALUES (%L, 'mama.q')$q$, :'M'), '23514', 'a username alone is refused: a recovery contact is needed');
INSERT INTO usra.users (id, username, email, display_name) VALUES (:'M', 'mama.q', 'mama@example.test', 'Mama');
SELECT 'PASS: sign-up with a username and a recovery email';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'X';
SELECT t.fails(format($q$INSERT INTO usra.users (id, email, username) VALUES (%L, 'x@example.test', 'mama.q')$q$, :'X'), '23505', 'a username can be taken once');
SELECT t.fails(format($q$INSERT INTO usra.users (id, email, email_verified_at) VALUES (%L, 'noor@example.test', now())$q$, :'X'), '23505', 'a verified email belongs to one account');
SELECT t.fails(format($q$INSERT INTO usra.users (id, email) VALUES (%L, 'Mixed@Example.test')$q$, :'X'), '23514', 'emails are stored in lower case');
INSERT INTO usra.users (id, phone_e164, display_name) VALUES (:'X', '+97455500001', 'Xavier');
SELECT 'PASS: an unverified number can repeat, so nobody can block the real owner';
SELECT t.fails(format($q$UPDATE usra.users SET phone_verified_at = now() WHERE id = %L$q$, :'X'), '23505', 'but it cannot be verified twice');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.ok(usra.auth_find_user_by_phone('+97455500001') = :'A', 'phone lookup finds the verified owner');
SELECT t.ok(usra.auth_find_user_by_email('Noor@Example.test') = :'N', 'email lookup ignores case');
SELECT t.ok(usra.auth_find_user_by_email('mama@example.test') IS NULL, 'an unverified email does not log in');
SELECT t.ok(usra.auth_find_user_by_username('Mama.Q') = :'M', 'username lookup ignores case');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
UPDATE usra.users SET email = 'noor2@example.test' WHERE id = :'N';
SELECT t.ok((SELECT email_verified_at IS NULL AND email = 'noor2@example.test' FROM usra.my_account()), 'changing the email makes it unverified again');
UPDATE usra.users SET email_verified_at = now() WHERE id = :'N';
COMMIT;

\echo '== 2. family: invitations, managers, privacy =='
BEGIN; SET LOCAL ROLE usra_ops; UPDATE usra.households SET plan = 'family' WHERE id = :'hh'; COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.household_invitations (household_id, role, invitee_label, token_sha256, invited_by_user_id, expires_at) VALUES
  (:'hh', 'co_manager', 'Noor', sha256('i-noor'), :'A', now() + interval '7 days'),
  (:'hh', 'member', 'Mama', sha256('i-mama'), :'A', now() + interval '7 days'),
  (:'hh', 'member', 'Old', sha256('i-cancel'), :'A', now() + interval '7 days');
UPDATE usra.household_invitations SET cancelled_at = now() WHERE token_sha256 = sha256('i-cancel');
SELECT t.fails(format($q$INSERT INTO usra.household_invitations (household_id, token_sha256, invited_by_user_id, expires_at) VALUES (%L, sha256('l'), %L, now() + interval '31 days')$q$, :'hh', :'A'), '23514', 'an invitation lasts 30 days at most');
SELECT t.fails(format($q$INSERT INTO usra.household_members (household_id, user_id, role) VALUES (%L, %L, 'member')$q$, :'hh', :'M'), '42501', 'nobody can be added without accepting');
SELECT t.fails($q$SELECT usra.accept_household_invitation(sha256('i-mama'))$q$, 'UQ009', 'an existing member cannot use up an invitation');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT usra.accept_household_invitation(sha256('i-noor'), 'Noor') \gset j_
SELECT id AS p_n FROM usra.persons WHERE user_id = :'N' \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT usra.accept_household_invitation(sha256('i-mama'), 'Mama') \gset j_
SELECT id AS p_m FROM usra.persons WHERE user_id = :'M' \gset
SELECT t.eq((SELECT count(*) FROM usra.household_invitations), 0, 'a plain member cannot see invitations');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'X';
SELECT t.fails($q$SELECT usra.accept_household_invitation(sha256('i-mama'))$q$, 'UQ009', 'an invitation works once');
SELECT t.fails($q$SELECT usra.accept_household_invitation(sha256('i-cancel'))$q$, 'UQ009', 'a cancelled invitation does not work');
SELECT t.eq((SELECT count(*) FROM usra.persons), 0, 'an outsider sees no family members');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
UPDATE usra.persons SET date_of_birth = '1960-01-15', sex = 'female', residence_country = 'QA' WHERE id = :'p_m';
INSERT INTO usra.passport_facts (household_id, person_id, kind, value, approved_by_user_id) VALUES (:'hh', :'p_m', 'allergy', '{"none_known": true}', :'M');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action) VALUES (:'hh', 'user', :'M', :'p_m', 'passport.viewed');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, action) VALUES (:'hh', 'user', :'M', 'household.joined');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE household_id = :'hh'), 3, 'members see who is in the plan');
SELECT t.eq((SELECT count(display_name) FROM usra.users WHERE id IN (:'N', :'M')), 2, 'and their names');
SELECT t.fails('SELECT phone_e164 FROM usra.users', '42501', 'phone numbers are not readable');
SELECT t.fails('SELECT email, username FROM usra.users', '42501', 'emails and usernames are not readable');
SELECT t.fails('SELECT date_of_birth, sex FROM usra.persons', '42501', 'birth date and sex are not readable');
SELECT t.eq((SELECT count(*) FROM usra.person_basics() WHERE person_id = :'p_m'), 0, 'who started the plan does not get Mama''s basics');
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_m'), 0, 'nor her health record');
SELECT t.eq((SELECT count(*) FROM usra.audit_events WHERE person_id = :'p_m'), 0, 'nor the log of her record');
SELECT t.eq((SELECT count(*) FROM usra.audit_events WHERE action = 'household.joined'), 1, 'but plan-level events are visible to a plan manager');
SELECT t.fails(format($q$INSERT INTO usra.persons (household_id, managed_by_user_id, display_name, created_by_user_id) VALUES (%L, %L, 'x', %L)$q$, :'hh', :'N', :'A'), '42501', 'you cannot create a profile for someone else to manage');
INSERT INTO usra.persons (household_id, managed_by_user_id, display_name, date_of_birth, sex, residence_country, is_minor, created_by_user_id)
VALUES (:'hh', :'A', 'Layla', current_date - interval '5 years', 'female', 'QA', true, :'A') RETURNING id AS p_l \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
UPDATE usra.persons SET managed_by_user_id = :'N' WHERE id = :'p_l';
UPDATE usra.households SET name = 'Al Example family' WHERE id = :'hh';
UPDATE usra.household_members SET role = 'co_manager' WHERE user_id = :'M';
UPDATE usra.household_members SET role = 'member' WHERE user_id = :'A';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT t.ok((SELECT managed_by_user_id = :'A' FROM usra.persons WHERE id = :'p_l'), 'a co-manager cannot make herself a child''s guardian');
SELECT t.ok((SELECT name = 'Al Example family' FROM usra.households WHERE id = :'hh'), 'a co-manager can manage the plan');
SELECT t.ok((SELECT role = 'co_manager' FROM usra.household_members WHERE user_id = :'M'), 'a co-manager can make another member a manager');
SELECT t.ok((SELECT role = 'owner' FROM usra.household_members WHERE user_id = :'A'), 'nobody can demote who started the plan');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.ok((SELECT date_of_birth = '1960-01-15' AND sex = 'female' FROM usra.person_basics() WHERE person_id = :'p_m'), 'Mama reads her own basics');
COMMIT;

\echo '== 3. health records: origin, filters, voice =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
VALUES (:'hh', :'p_m', :'M', 'camera', :'hh' || '/lab.pdf', 'application/pdf', 10, sha256('lab')) RETURNING id AS doc \gset
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
VALUES (:'hh', :'p_m', :'M', 'voice', :'hh' || '/note.m4a', 'audio/mp4', 10, sha256('note')) RETURNING id AS note \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker; SET LOCAL app.user_id = :'M';
INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version, medical_field, result_type, occurred_on)
VALUES (:'hh', :'doc', :'p_m', 'test_result', '{"name": "Example test", "value": "as written"}', 1, 'q', 0.9, 'v', 'cardiology', 'blood_test', '2026-11-01') RETURNING id AS ex_doc \gset
INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version)
VALUES (:'hh', :'note', :'p_m', 'condition', '{"name": "as spoken"}', 1, 'q', 0.9, 'v') RETURNING id AS ex_note \gset
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, kind, value, approved_by_user_id) VALUES (%L, %L, 'condition', '{}', %L)$q$, :'hh', :'p_m', :'M'), '42501', 'the worker cannot enter facts as if a person typed them');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
UPDATE usra.extracted_items SET review_status = 'approved', reviewed_by_user_id = :'M', reviewed_at = now() WHERE id IN (:'ex_doc', :'ex_note');
INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id, medical_field, result_type, occurred_on)
VALUES (:'hh', :'p_m', :'ex_doc', 'test_result', '{"name": "Example test", "value": "as written"}', :'M', 'cardiology', 'blood_test', '2026-11-01') RETURNING id AS f_doc \gset
INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id, origin)
VALUES (:'hh', :'p_m', :'ex_note', 'condition', '{"name": "corrected"}', :'M', 'document') RETURNING id AS f_note \gset
INSERT INTO usra.passport_facts (household_id, person_id, kind, value, approved_by_user_id, origin)
VALUES (:'hh', :'p_m', 'condition', '{"name": "typed"}', :'M', 'document') RETURNING id AS f_self \gset
SELECT t.ok((SELECT origin = 'document' AND value_edited_at IS NULL FROM usra.passport_facts WHERE id = :'f_doc'), 'a fact from a document is labelled so');
SELECT t.ok((SELECT origin = 'voice_note' AND value_edited_at IS NOT NULL FROM usra.passport_facts WHERE id = :'f_note'), 'a spoken, corrected fact is labelled voice note and edited');
SELECT t.ok((SELECT origin = 'self_entered' FROM usra.passport_facts WHERE id = :'f_self'), 'a typed fact cannot pass itself off as a document');
SELECT t.fails(format($q$UPDATE usra.passport_facts SET origin = 'document' WHERE id = %L$q$, :'f_self'), '42501', 'origin cannot be changed later');
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_m' AND medical_field = 'cardiology' AND result_type = 'blood_test' AND occurred_on >= '2026-10-01'), 1, 'results filter by field, type and date');
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, kind, value, approved_by_user_id, result_type) VALUES (%L, %L, 'condition', '{}', %L, 'imaging')$q$, :'hh', :'p_m', :'M'), '23514', 'only test results have a test type');
INSERT INTO usra.supplies (household_id, person_id, kind, name, unit, quantity, last_filled, expires_on, created_by_user_id)
VALUES (:'hh', :'p_m', 'medicine', 'Example', 'tablets', 10, current_date, current_date + 10, :'M') RETURNING id AS sup \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_ops;
SELECT t.fails(format($q$UPDATE usra.extracted_items SET medical_field = 'neurology' WHERE id = %L$q$, :'ex_doc'), 'UQ006', 'a reviewed draft''s field is frozen');
COMMIT;

\echo '== 4. guidance: approved rules only =='
BEGIN; SET LOCAL ROLE usra_ops;
INSERT INTO usra.prevention_items VALUES ('test_vaccine', 'vaccine', 'Test vaccine'), ('test_check', 'check_up', 'Test check');
INSERT INTO usra.guidance_rules (country_code, kind, prevention_code, title, description, source_name, source_url, sex, from_age_months, until_age_months, interval_months, effective_from)
VALUES ('QA', 'vaccine', 'test_vaccine', 'T', 'D', 'S', 'https://example.test', NULL, 48, 84, NULL, '2020-01-01') RETURNING id AS r_vac \gset
INSERT INTO usra.guidance_rules (country_code, kind, prevention_code, title, description, source_name, source_url, sex, from_age_months, interval_months, effective_from)
VALUES ('QA', 'check_up', 'test_check', 'T', 'D', 'S', 'https://example.test', 'female', 600, 24, '2020-01-01') RETURNING id AS r_chk \gset
INSERT INTO usra.guidance_rules (country_code, kind, prevention_code, title, description, source_name, source_url, from_age_months, interval_months, effective_from)
VALUES ('QA', 'booster', 'test_vaccine', 'T', 'D', 'S', 'https://example.test', 600, 120, '2020-01-01') RETURNING id AS r_boo \gset
SELECT t.fails(format($q$UPDATE usra.guidance_rules SET status = 'approved' WHERE id = %L$q$, :'r_vac'), '23514', 'a rule cannot be approved without a name');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT t.eq((SELECT count(*) FROM usra.guidance_rules), 0, 'draft guidance is invisible to the app');
SELECT t.fails($q$UPDATE usra.guidance_rules SET title = 'x'$q$, '42501', 'the app cannot edit guidance');
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker; SET LOCAL app.user_id = :'A';
SELECT t.eq((SELECT count(*) FROM usra.guidance_due(current_date + 3650)), 0, 'draft guidance triggers nothing');
SELECT t.fails(format($q$INSERT INTO usra.reminders (household_id, person_id, kind, guidance_rule_id, due_on, remind_at) VALUES (%L, %L, 'vaccine', %L, current_date, now())$q$, :'hh', :'p_l', :'r_vac'), 'UQ008', 'no reminder from an unapproved rule');
COMMIT;
BEGIN; SET LOCAL ROLE usra_ops;
UPDATE usra.guidance_rules SET status = 'approved', approved_by = 'Dr Test, example', approved_at = now();
SELECT t.fails(format($q$UPDATE usra.guidance_rules SET description = 'x' WHERE id = %L$q$, :'r_vac'), 'UQ008', 'approved wording cannot be changed');
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker; SET LOCAL app.user_id = :'A';
SELECT t.eq((SELECT count(*) FROM usra.guidance_due(current_date) WHERE person_id = :'p_l' AND guidance_rule_id = :'r_vac' AND act_as_user_id = :'A'), 1, 'Layla (5) matches the age 4 to 7 vaccine rule');
SELECT t.eq((SELECT count(*) FROM usra.guidance_due(current_date) WHERE person_id = :'p_m' AND guidance_rule_id = :'r_chk'), 1, 'Mama matches the check-up rule for women over 50');
SELECT t.eq((SELECT count(*) FROM usra.guidance_due(current_date) WHERE guidance_rule_id = :'r_boo'), 0, 'no booster without a recorded first dose');
SELECT t.eq((SELECT count(*) FROM usra.guidance_due(current_date) WHERE person_id IN (:'p_a', :'p_n')), 0, 'people with no age, sex or country recorded get nothing');
SELECT t.fails(format($q$INSERT INTO usra.reminders (household_id, person_id, kind, guidance_rule_id, due_on, remind_at) VALUES (%L, %L, 'vaccine', %L, current_date, now())$q$, :'hh', :'p_l', :'r_vac'), 'UQ008', 'a made-up due date is refused');
INSERT INTO usra.reminders (household_id, person_id, kind, guidance_rule_id, due_on, remind_at)
SELECT household_id, person_id, kind, guidance_rule_id, due_on, now() FROM usra.guidance_due(current_date) WHERE person_id = :'p_l';
SELECT t.eq((SELECT count(*) FROM usra.guidance_due(current_date) WHERE person_id = :'p_l'), 0, 'once scheduled, it is not offered again');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
INSERT INTO usra.passport_facts (household_id, person_id, kind, value, approved_by_user_id, prevention_code, occurred_on) VALUES
  (:'hh', :'p_m', 'check_up', '{}', :'M', 'test_check', current_date - 30), (:'hh', :'p_m', 'immunisation_record', '{}', :'M', 'test_vaccine', '2015-06-01');
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker;
SELECT t.eq((SELECT count(*) FROM usra.guidance_due(current_date) WHERE guidance_rule_id = :'r_chk'), 0, 'a recent check-up silences the reminder');
SELECT t.ok((SELECT due_on = (current_date - 30 + interval '24 months')::date FROM usra.guidance_due(current_date + 1000) WHERE guidance_rule_id = :'r_chk'), 'the next one is counted from the last');
SELECT t.ok((SELECT due_on = '2025-06-01' FROM usra.guidance_due(current_date) WHERE guidance_rule_id = :'r_boo'), 'the booster is due ten years after the recorded dose');
COMMIT;

\echo '== 5. reminders: got it / remind me closer =='
BEGIN; SET LOCAL ROLE usra_worker; SET LOCAL app.user_id = :'M';
SELECT t.eq((SELECT count(*) FROM usra.supplies_expiring(current_date + 14) WHERE supply_id = :'sup' AND act_as_user_id = :'M'), 1, 'sweep finds the medicine about to expire');
INSERT INTO usra.reminders (household_id, person_id, kind, supply_id, due_on, remind_at) VALUES (:'hh', :'p_m', 'expiry', :'sup', current_date + 10, now()) RETURNING id AS rem \gset
SELECT t.fails(format($q$INSERT INTO usra.reminders (household_id, person_id, kind, supply_id, due_on, remind_at) VALUES (%L, %L, 'expiry', %L, current_date + 10, now())$q$, :'hh', :'p_m', :'sup'), '23505', 'the same reminder is not created twice');
SELECT t.fails(format($q$INSERT INTO usra.reminders (household_id, person_id, kind, supply_id, due_on, remind_at) VALUES (%L, %L, 'renewal', %L, current_date, now())$q$, :'hh', :'p_m', :'sup'), '23514', 'a reminder''s kind must match what it is about');
SELECT t.eq((SELECT count(*) FROM usra.due_reminders(now()) WHERE reminder_id = :'rem'), 1, 'sweep finds the due reminder');
SELECT t.ok(usra.mark_reminder(:'rem', 'sent'), 'the worker marks it sent');
SELECT t.ok(NOT usra.mark_reminder(:'rem', 'sent'), 'and cannot send it twice');
SELECT t.fails(format($q$SELECT usra.mark_reminder(%L, 'acknowledged')$q$, :'rem'), 'UQ007', 'the worker cannot answer for a person');
SELECT t.fails($q$UPDATE usra.reminders SET status = 'acknowledged'$q$, '42501', 'not even directly');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
UPDATE usra.reminders SET status = 'acknowledged' WHERE id = :'rem';
SELECT t.eq((SELECT count(*) FROM usra.reminders WHERE person_id = :'p_m'), 0, 'another member cannot see or answer Mama''s reminders');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.fails(format($q$UPDATE usra.reminders SET status = 'scheduled' WHERE id = %L$q$, :'rem'), 'UQ007', 'remind me closer needs a later time');
UPDATE usra.reminders SET status = 'scheduled', remind_at = now() + interval '7 days' WHERE id = :'rem';
SELECT t.ok((SELECT snooze_count = 1 AND status = 'scheduled' FROM usra.reminders WHERE id = :'rem'), 'remind me closer to the time');
UPDATE usra.reminders SET status = 'acknowledged' WHERE id = :'rem';
SELECT t.ok((SELECT acknowledged_at IS NOT NULL FROM usra.reminders WHERE id = :'rem'), 'got it');
SELECT t.fails(format($q$UPDATE usra.reminders SET status = 'scheduled', remind_at = now() + interval '9 days' WHERE id = %L$q$, :'rem'), 'UQ007', 'an answered reminder stays answered');
INSERT INTO usra.reminder_preferences (user_id, kind, enabled) VALUES (:'M', 'refill', false);
SELECT usra.register_push_device('ios', 'token-0123456789') \gset d_
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT t.eq((SELECT count(*) FROM usra.push_devices) + (SELECT count(*) FROM usra.reminder_preferences), 0, 'devices and preferences are private');
SELECT usra.register_push_device('ios', 'token-0123456789') \gset d_
SELECT t.eq((SELECT count(*) FROM usra.push_devices), 1, 'a phone that changes hands follows the new sign-in');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.eq((SELECT count(*) FROM usra.push_devices), 0, 'and stops notifying the previous person');
COMMIT;

\echo '== 6. sharing documents with a doctor =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
INSERT INTO usra.document_shares (household_id, person_id, recipient_label, token_sha256, created_by_user_id, expires_at)
VALUES (:'hh', :'p_m', 'Dr Example', sha256('s1'), :'M', now() + interval '1 day') RETURNING id AS sh \gset
INSERT INTO usra.document_share_items VALUES (:'hh', :'sh', :'doc');
SELECT t.fails(format($q$INSERT INTO usra.document_shares (household_id, person_id, token_sha256, created_by_user_id, expires_at) VALUES (%L, %L, sha256('s2'), %L, now() + interval '31 days')$q$, :'hh', :'p_m', :'M'), '23514', 'a share lasts 30 days at most');
INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id) VALUES (:'hh', :'p_m', :'N', ARRAY['view_documents'], :'M');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT t.fails(format($q$INSERT INTO usra.document_shares (household_id, person_id, token_sha256, created_by_user_id, expires_at) VALUES (%L, %L, sha256('s3'), %L, now() + interval '1 day')$q$, :'hh', :'p_m', :'N'), '42501', 'someone allowed to view cannot share onwards');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.document_shares (household_id, person_id, token_sha256, created_by_user_id, expires_at)
VALUES (:'hh', :'p_l', sha256('s4'), :'A', now() + interval '1 day') RETURNING id AS sh_l \gset
SELECT t.fails(format($q$INSERT INTO usra.document_share_items VALUES (%L, %L, %L)$q$, :'hh', :'sh_l', :'doc'), '42501', 'Mama''s document cannot be put in Layla''s share');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.eq((SELECT count(*) FROM usra.open_document_share(sha256('s1')) WHERE inbox_item_id = :'doc' AND person_name = 'Mama'), 1, 'the doctor opens exactly the shared document, without an account');
SELECT t.eq((SELECT count(*) FROM usra.open_document_share(sha256('wrong'))), 0, 'a wrong code shows nothing');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.eq((SELECT count(*) FROM usra.audit_events WHERE action = 'share.opened' AND object_id = :'sh'), 1, 'Mama sees that it was opened');
SELECT t.fails(format($q$UPDATE usra.document_shares SET expires_at = now() + interval '9 days' WHERE id = %L$q$, :'sh'), '42501', 'a share cannot be extended');
UPDATE usra.document_shares SET revoked_at = now(), revoked_by_user_id = :'M' WHERE id = :'sh';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.eq((SELECT count(*) FROM usra.open_document_share(sha256('s1'))), 0, 'after cancelling, the link shows nothing');
COMMIT;
BEGIN; SET LOCAL session_replication_role = replica;
UPDATE usra.document_shares SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day', revoked_at = NULL, revoked_by_user_id = NULL WHERE id = :'sh';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.eq((SELECT count(*) FROM usra.open_document_share(sha256('s1'))), 0, 'an expired link shows nothing');
COMMIT;

\echo '== whole schema: nothing left open =='
SELECT t.eq((SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'usra' AND c.relkind = 'r' AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
    AND c.relname NOT IN ('plans', 'medical_fields', 'result_types', 'prevention_items')), 0, 'every table with user data has forced row security');
SELECT t.eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'usra' AND p.prosecdef AND (p.proowner <> 'usra_authz'::regrole OR p.proconfig IS NULL
    OR EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0))), 0, 'every elevated function is pinned, owned by usra_authz and closed to PUBLIC');
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.eq((SELECT count(*) FROM usra.reminders) + (SELECT count(*) FROM usra.document_shares) + (SELECT count(*) FROM usra.document_share_items)
  + (SELECT count(*) FROM usra.household_invitations) + (SELECT count(*) FROM usra.push_devices) + (SELECT count(*) FROM usra.person_basics())
  + (SELECT count(*) FROM usra.my_account()), 0, 'no acting user, no rows in any new table');
COMMIT;

\echo ''
\echo 'ALL TESTS PASSED'
