-- =============================================================================
-- Usra · Phase 1 schema tests
-- Run on a SCRATCH database after 0001_core.sql and 0003_user_stories.sql, as a superuser, so the
-- script can switch between roles:
--   psql -X -v ON_ERROR_STOP=1 -At -d <scratch_db> -f db/tests/phase1_test.sql
-- Every check prints "PASS: ..." or stops the script with "FAIL: ...".
-- Tenant checks run as usra_app / usra_worker (NOSUPERUSER NOBYPASSRLS,
-- not table owners); constraint-only checks run as usra_ops (BYPASSRLS) to
-- show that the database rule holds even without RLS.
-- The acting user is set per transaction (SET LOCAL app.user_id = ... is the
-- same as the app's set_config('app.user_id', $1, true)).
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned

-- ---------- test helpers -----------------------------------------------------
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

-- Rows visible to the current role/user in every tenant table, optionally
-- restricted to one household.
CREATE FUNCTION t.visible(p_household uuid DEFAULT NULL) RETURNS TABLE (tbl text, n bigint)
LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.table_name FROM information_schema.columns c
           WHERE c.table_schema = 'usra' AND c.column_name = 'household_id'
             AND c.table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'usra')
           ORDER BY 1 LOOP
    tbl := r.table_name;
    EXECUTE format('SELECT count(*) FROM usra.%I WHERE $1 IS NULL OR household_id = $1', r.table_name)
      INTO n USING p_household;
    RETURN NEXT;
  END LOOP;
  tbl := 'households';
  SELECT count(*) INTO n FROM usra.households h WHERE p_household IS NULL OR h.id = p_household; RETURN NEXT;
  IF p_household IS NULL THEN
    tbl := 'users';         SELECT count(*) INTO n FROM usra.users;         RETURN NEXT;
    tbl := 'user_passkeys'; SELECT count(*) INTO n FROM usra.user_passkeys; RETURN NEXT;
  END IF;
END $$;

-- Users (H Huda, S Sara, A Ahmed, N Noor, O Omar)
\set H 'a0000000-0000-4000-8000-000000000001'
\set S 'a0000000-0000-4000-8000-000000000002'
\set A 'a0000000-0000-4000-8000-000000000003'
\set N 'a0000000-0000-4000-8000-000000000004'
\set O 'a0000000-0000-4000-8000-000000000005'

\echo '== setup: sign-up through the app role =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
INSERT INTO usra.users (id, phone_e164, phone_verified_at, display_name) VALUES (:'H', '+97455500001', now(), 'Huda');
SELECT usra.create_household('Huda', 'QA', 'Huda') AS hh_huda \gset
SELECT id AS p_huda FROM usra.persons WHERE user_id = :'H' \gset
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
INSERT INTO usra.users (id, phone_e164, phone_verified_at, display_name) VALUES (:'S', '+97455500002', now(), 'Sara');
SELECT usra.create_household('Sara', 'QA', 'Sara') AS hh_sara \gset
SELECT id AS p_sara FROM usra.persons WHERE user_id = :'S' \gset
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.users (id, phone_e164, phone_verified_at, display_name) VALUES (:'A', '+97455500003', now(), 'Ahmed');
SELECT usra.create_household('Ahmed family', 'QA', 'Ahmed') AS hh_ahmed \gset
SELECT id AS p_ahmed FROM usra.persons WHERE user_id = :'A' \gset
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
INSERT INTO usra.users (id, phone_e164, phone_verified_at, display_name) VALUES (:'N', '+97455500004', now(), 'Noor');
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O';
INSERT INTO usra.users (id, phone_e164, phone_verified_at, display_name) VALUES (:'O', '+97455500005', now(), 'Omar');
SELECT usra.create_household('Omar', 'QA', 'Omar') AS hh_omar \gset
SELECT id AS p_omar FROM usra.persons WHERE user_id = :'O' \gset
COMMIT;

\echo '== setup: billing (ops) sets plans =='
BEGIN; SET LOCAL ROLE usra_ops;
UPDATE usra.households SET plan = 'individual' WHERE id IN (:'hh_huda', :'hh_sara');
UPDATE usra.households SET plan = 'family' WHERE id = :'hh_ahmed';
COMMIT;

\echo '== setup: Ahmed adds Noor (co-manager) and Layla (minor) =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.household_invitations (household_id, role, invitee_label, token_sha256, invited_by_user_id, expires_at)
VALUES (:'hh_ahmed', 'co_manager', 'Noor', sha256('invite-noor'), :'A', now() + interval '7 days');
INSERT INTO usra.persons (household_id, managed_by_user_id, display_name, relationship, date_of_birth, is_minor, created_by_user_id)
VALUES (:'hh_ahmed', :'A', 'Layla', 'daughter', '2018-04-02', true, :'A') RETURNING id AS p_layla \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT usra.accept_household_invitation(sha256('invite-noor'), 'Noor') AS hh_joined \gset
SELECT id AS p_noor FROM usra.persons WHERE user_id = :'N' \gset
COMMIT;

\echo '== setup: Huda uploads a discharge letter; the worker reads it; Huda reviews =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
VALUES (:'hh_huda', :'p_huda', :'H', 'share_sheet', :'hh_huda' || '/inbox/letter-1.pdf', 'application/pdf', 182044, sha256('letter-1'))
RETURNING id AS inbox_huda \gset
COMMIT;

BEGIN; SET LOCAL ROLE usra_worker; SET LOCAL app.user_id = :'H';
UPDATE usra.inbox_items SET status = 'reading', page_count = 2 WHERE id = :'inbox_huda';
INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version)
VALUES (:'hh_huda', :'inbox_huda', :'p_huda', 'medication',
        '{"name": "Amlodipine", "strength": "5 mg", "directions": "one tablet in the morning"}',
        1, 'Amlodipine 5 mg - one tablet in the morning', 0.94, 'care-planner@1.0')
RETURNING id AS ex_huda_med \gset
INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version)
VALUES (:'hh_huda', :'inbox_huda', :'p_huda', 'appointment', '{"what": "Cardiology follow-up", "when": "in 6 weeks"}',
        2, 'Follow up in cardiology clinic in 6 weeks', 0.81, 'care-planner@1.0')
RETURNING id AS ex_huda_appt \gset
INSERT INTO usra.document_chunks (household_id, inbox_item_id, person_id, chunk_index, page, content) VALUES
  (:'hh_huda', :'inbox_huda', :'p_huda', 0, 1, 'Discharge medications: Amlodipine 5 mg tablets, one tablet in the morning.'),
  (:'hh_huda', :'inbox_huda', :'p_huda', 1, 2, 'Follow up in cardiology clinic in 6 weeks.');
UPDATE usra.inbox_items SET status = 'needs_review' WHERE id = :'inbox_huda';
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, agent_name, person_id, action, object_type, object_id)
VALUES (:'hh_huda', 'agent', :'H', 'care_planner', :'p_huda', 'inbox.read', 'inbox_item', :'inbox_huda');
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
UPDATE usra.extracted_items SET review_status = 'approved', reviewed_by_user_id = :'H', reviewed_at = now() WHERE id = :'ex_huda_med';
INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
VALUES (:'hh_huda', :'p_huda', :'ex_huda_med', 'medication', '{"name": "Amlodipine", "strength": "5 mg", "directions": "one tablet in the morning"}', :'H')
RETURNING id AS fact_huda \gset
UPDATE usra.inbox_items SET status = 'filed' WHERE id = :'inbox_huda';
INSERT INTO usra.timeline_events (household_id, person_id, kind, title, starts_at, recurrence_rule, next_occurrence_at, created_by_user_id)
VALUES (:'hh_huda', :'p_huda', 'follow_up', 'Cardiology follow-up', '2027-01-29 09:00+03', NULL, '2027-01-29 09:00+03', :'H');
INSERT INTO usra.supplies (household_id, person_id, kind, name, directions_as_written, unit, quantity, use_per_day, last_filled, created_by_user_id, source_extracted_item_id)
VALUES (:'hh_huda', :'p_huda', 'medicine', 'Amlodipine 5 mg', 'one tablet in the morning', 'tablets', 30, 1, '2026-12-01', :'H', :'ex_huda_med')
RETURNING id AS supply_huda \gset
INSERT INTO usra.coverages (household_id, person_id, insurer_name, plan_name, member_number, card_front_object_key, created_by_user_id)
VALUES (:'hh_huda', :'p_huda', 'Fictional Insurer QA', 'Gold', 'M-0001', :'hh_huda' || '/cards/front.jpg', :'H');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
VALUES (:'hh_huda', 'user', :'H', :'p_huda', 'passport.fact_approved', 'passport_fact', :'fact_huda');
-- client-supplied chain fields are ignored by the trigger
INSERT INTO usra.audit_events (household_id, seq, occurred_at, actor_kind, actor_user_id, action, prev_hash, row_hash)
VALUES (:'hh_huda', 999, '2000-01-01', 'user', :'H', 'household.viewed', sha256('x'), sha256('y'));
COMMIT;

\echo '== setup: Omar (Free) and Ahmed/Layla data =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O';
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
VALUES (:'hh_omar', :'p_omar', :'O', 'camera', :'hh_omar' || '/inbox/o1.jpg', 'image/jpeg', 5000, sha256('o1'));
INSERT INTO usra.timeline_events (household_id, person_id, kind, title, starts_at, created_by_user_id)
VALUES (:'hh_omar', :'p_omar', 'appointment', 'Dentist', '2027-02-01 10:00+03', :'O');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, action) VALUES (:'hh_omar', 'user', :'O', 'household.created');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, action) VALUES (:'hh_omar', 'user', :'O', 'inbox.uploaded');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, action) VALUES (:'hh_omar', 'user', :'O', 'timeline.created');
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256, status)
VALUES (:'hh_ahmed', :'p_layla', :'A', 'camera', :'hh_ahmed' || '/inbox/vacc.jpg', 'image/jpeg', 9000, sha256('vacc'), 'received')
RETURNING id AS inbox_layla \gset
INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version)
VALUES (:'hh_ahmed', :'inbox_layla', :'p_layla', 'immunisation_record', '{"vaccine": "MMR", "dose": "2nd dose"}', 1, 'MMR 2nd dose given', 0.9, 'care-planner@1.0')
RETURNING id AS ex_layla \gset
UPDATE usra.extracted_items SET review_status = 'approved', reviewed_by_user_id = :'A', reviewed_at = now() WHERE id = :'ex_layla';
INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
VALUES (:'hh_ahmed', :'p_layla', :'ex_layla', 'immunisation_record', '{"vaccine": "MMR", "dose": "2nd dose"}', :'A');
-- second Layla document with only a pending draft (used by the refile test)
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
VALUES (:'hh_ahmed', :'p_layla', :'A', 'camera', :'hh_ahmed' || '/inbox/school-form.jpg', 'image/jpeg', 7000, sha256('school'))
RETURNING id AS inbox_layla2 \gset
INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version)
VALUES (:'hh_ahmed', :'inbox_layla2', :'p_layla', 'contact', '{"name": "School nurse"}', 1, 'School nurse: ext 204', 0.7, 'care-planner@1.0')
RETURNING id AS ex_layla2 \gset
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action) VALUES (:'hh_ahmed', 'user', :'A', :'p_layla', 'passport.fact_approved');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action) VALUES (:'hh_ahmed', 'user', :'A', :'p_layla', 'passport.viewed');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action) VALUES (:'hh_ahmed', 'user', :'A', :'p_layla', 'timeline.viewed');
COMMIT;

-- =============================================================================
\echo ''
\echo '== (a) households are isolated =='
-- =============================================================================
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O';
SELECT t.eq((SELECT sum(n) FROM t.visible(:'hh_huda'))::bigint, 0, 'Omar sees 0 rows of Huda''s household across all tenant tables');
SELECT t.eq((SELECT sum(n) FROM t.visible(:'hh_ahmed'))::bigint, 0, 'Omar sees 0 rows of Ahmed''s household across all tenant tables');
SELECT t.ok((SELECT n FROM t.visible(:'hh_omar') WHERE tbl = 'timeline_events') = 1, 'Omar sees his own timeline event');
SELECT t.eq((SELECT count(*) FROM usra.users WHERE id = :'H'), 0, 'Omar cannot see Huda''s user row (phone number)');
SELECT t.fails(format($q$INSERT INTO usra.timeline_events (household_id, person_id, kind, title, starts_at, created_by_user_id)
  VALUES (%L, %L, 'other', 'x', now(), %L)$q$, :'hh_huda', :'p_huda', :'O'), '42501', 'Omar cannot write into Huda''s timeline');
SELECT t.fails(format($q$INSERT INTO usra.inbox_items (household_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
  VALUES (%L, %L, 'camera', %L, 'image/jpeg', 1, sha256('z'))$q$, :'hh_huda', :'O', :'hh_huda' || '/inbox/z.jpg'), '42501', 'Omar cannot drop a file into Huda''s Inbox');
-- An UPDATE of rows you cannot see is a silent no-op (checked below).
UPDATE usra.timeline_events SET title = 'hacked' WHERE household_id = :'hh_huda';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
SELECT t.eq((SELECT count(*) FROM usra.timeline_events WHERE title = 'hacked'), 0, 'Omar''s UPDATE of Huda''s rows changed nothing');
SELECT t.ok((SELECT bool_and(n > 0) FROM t.visible(:'hh_huda')
             WHERE tbl IN ('persons','inbox_items','extracted_items','passport_facts','timeline_events','supplies','coverages','document_chunks','audit_events','usage_counters')),
            'positive control: Huda sees her own rows in every care table');
COMMIT;

-- No acting user: not set at all, and '' left behind by an earlier
-- transaction on the same (pooled) connection.
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.eq((SELECT sum(n) FROM t.visible())::bigint, 0, 'usra_app with app.user_id never set sees 0 rows in every table');
COMMIT;
BEGIN; SELECT set_config('app.user_id', :'H', true) IS NOT NULL AS set_ok \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.ok(current_setting('app.user_id', true) = '', 'after a transaction-local set_config, the pooled connection holds ''''');
SELECT t.eq((SELECT sum(n) FROM t.visible())::bigint, 0, 'usra_app in the next transaction (setting = '''') sees 0 rows, no error');
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker;
SELECT t.eq((SELECT sum(n) FROM t.visible())::bigint, 0, 'usra_worker without an acting user sees 0 rows');
COMMIT;
BEGIN; SET LOCAL ROLE usra_owner;
SELECT t.eq((SELECT sum(n) FROM t.visible())::bigint, 0, 'table owner usra_owner sees 0 rows too (FORCE ROW LEVEL SECURITY)');
COMMIT;
SELECT t.ok(NOT rolsuper AND NOT rolbypassrls, 'role ' || rolname || ' is NOSUPERUSER NOBYPASSRLS')
FROM pg_roles WHERE rolname IN ('usra_app', 'usra_worker', 'usra_owner') ORDER BY rolname;

-- =============================================================================
\echo ''
\echo '== (b) cross-household grant: Huda grants Sara view_passport + manage_timeline =='
-- =============================================================================
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id)
VALUES (:'hh_huda', :'p_huda', :'S', ARRAY['view_passport', 'manage_timeline'], :'H') RETURNING id AS grant_sara \gset
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE id = :'p_huda'), 1, 'Sara sees Huda''s profile');
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_huda'), 1, 'Sara reads Huda''s passport facts');
SELECT t.eq((SELECT count(*) FROM usra.coverages WHERE person_id = :'p_huda'), 1, 'Sara reads Huda''s insurance card record');
SELECT t.eq((SELECT count(*) FROM usra.supplies WHERE person_id = :'p_huda'), 1, 'Sara reads Huda''s supplies');
SELECT t.eq((SELECT count(*) FROM usra.inbox_items WHERE person_id = :'p_huda'), 0, 'Sara cannot see Huda''s documents (no view_documents)');
SELECT t.eq((SELECT count(*) FROM usra.extracted_items WHERE person_id = :'p_huda'), 0, 'Sara cannot see Huda''s extracted drafts / source quotes');
SELECT t.eq((SELECT count(*) FROM usra.document_chunks WHERE search_tsv @@ websearch_to_tsquery('english', 'amlodipine')), 0, 'Sara''s document search finds nothing of Huda''s');
SELECT t.eq((SELECT count(*) FROM usra.households WHERE id = :'hh_huda'), 0, 'Sara is not a member of Huda''s household');
INSERT INTO usra.timeline_events (household_id, person_id, kind, title, starts_at, created_by_user_id)
VALUES (:'hh_huda', :'p_huda', 'reminder', 'Pick up Mama''s refill', '2026-12-28 17:00+03', :'S');
SELECT 'PASS: Sara (manage_timeline) adds an event to Huda''s timeline';
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action, object_type, object_id)
VALUES (:'hh_huda', 'user', :'S', :'p_huda', 'passport.viewed', 'person', :'p_huda');
SELECT 'PASS: Sara''s read of Huda''s passport is logged in Huda''s audit chain';
INSERT INTO usra.chat_threads (household_id, user_id, person_id, title) VALUES (:'hh_huda', :'S', :'p_huda', 'Mama''s tablets');
SELECT 'PASS: Sara starts a Concierge chat about Huda';
SELECT t.fails(format($q$INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id)
  VALUES (%L, %L, %L, ARRAY['view_documents'], %L)$q$, :'hh_huda', :'p_huda', :'O', :'S'), '42501', 'Sara cannot re-grant Huda''s data to someone else');
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
  VALUES (%L, %L, %L, 'appointment', '{}', %L)$q$, :'hh_huda', :'p_huda', :'ex_huda_appt', :'S'), '23503', 'Sara cannot file a fact from a draft that was never approved');
COMMIT;

BEGIN; SET LOCAL ROLE usra_worker; SET LOCAL app.user_id = :'H';
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
  VALUES (%L, %L, %L, 'appointment', '{}', %L)$q$, :'hh_huda', :'p_huda', :'ex_huda_appt', :'H'), '42501', 'the worker (agents) cannot create passport facts');
SELECT t.fails(format($q$UPDATE usra.extracted_items SET review_status = 'approved' WHERE id = %L$q$, :'ex_huda_appt'), '42501', 'the worker cannot approve its own drafts');
SELECT t.fails(format($q$INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id)
  VALUES (%L, %L, %L, ARRAY['view_passport'], %L)$q$, :'hh_huda', :'p_huda', :'O', :'H'), '42501', 'the worker cannot create access grants');
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
UPDATE usra.access_grants SET revoked_at = now(), revoked_by_user_id = :'H' WHERE id = :'grant_sara';
SELECT 'PASS: Huda revokes Sara''s grant';
SELECT t.fails(format($q$UPDATE usra.access_grants SET revoked_at = NULL, revoked_by_user_id = NULL WHERE id = %L$q$, :'grant_sara'), 'UQ005', 'a revoked grant cannot be un-revoked');
SELECT t.fails(format($q$DELETE FROM usra.access_grants WHERE id = %L$q$, :'grant_sara'), '42501', 'grants cannot be hard-deleted by the app');
COMMIT;

BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE id = :'p_huda'), 0, 'after revoke: Sara no longer sees Huda''s profile');
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_huda'), 0, 'after revoke: no passport facts');
SELECT t.eq((SELECT count(*) FROM usra.timeline_events WHERE person_id = :'p_huda'), 0, 'after revoke: no timeline (including the event Sara added)');
SELECT t.eq((SELECT sum(n) FROM t.visible(:'hh_huda') WHERE tbl NOT IN ('access_grants', 'audit_events'))::bigint, 0, 'after revoke: 0 rows in every Huda care table');
SELECT t.eq((SELECT count(*) FROM usra.chat_threads WHERE person_id = :'p_huda'), 0, 'after revoke: Sara''s chat thread about Huda is hidden too');
SELECT t.eq((SELECT count(*) FROM usra.access_grants WHERE id = :'grant_sara' AND revoked_at IS NOT NULL), 1, 'Sara can still see that her grant was revoked');
COMMIT;

-- =============================================================================
\echo ''
\echo '== (c) minors: the guardian sees the child; other members need a grant =='
-- =============================================================================
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_layla'), 1, 'guardian Ahmed sees Layla''s passport');
SELECT t.eq((SELECT count(*) FROM usra.inbox_items WHERE person_id = :'p_layla'), 2, 'guardian Ahmed sees Layla''s documents');
SELECT t.fails(format($q$INSERT INTO usra.persons (household_id, user_id, display_name, is_minor, created_by_user_id)
  VALUES (%L, %L, 'Kid with login', true, %L)$q$, :'hh_ahmed', :'A', :'A'), '23514', 'a minor cannot be a self-managed login profile');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE id = :'p_layla'), 1, 'co-manager Noor sees Layla in the household profile list');
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_layla'), 0, 'but Noor cannot read Layla''s passport without a grant');
SELECT t.fails(format($q$INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id)
  VALUES (%L, %L, %L, ARRAY['view_passport'], %L)$q$, :'hh_ahmed', :'p_layla', :'N', :'N'), '42501', 'Noor cannot grant herself access to Layla');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id)
VALUES (:'hh_ahmed', :'p_layla', :'N', ARRAY['view_passport'], :'A');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_layla'), 1, 'after the guardian grants it, Noor reads Layla''s passport');
SELECT t.eq((SELECT count(*) FROM usra.inbox_items WHERE person_id = :'p_layla'), 0, 'and still not Layla''s documents');
COMMIT;
-- Sara (another household) gets view_documents for Layla, uploads a form, then loses access.
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id)
VALUES (:'hh_ahmed', :'p_layla', :'S', ARRAY['view_documents'], :'A') RETURNING id AS grant_docs \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
VALUES (:'hh_ahmed', :'p_layla', :'S', 'app_upload', :'hh_ahmed' || '/inbox/from-sara.pdf', 'application/pdf', 300, sha256('from-sara'));
SELECT t.eq((SELECT count(*) FROM usra.inbox_items WHERE person_id = :'p_layla'), 3, 'a cross-household grantee with view_documents (Sara) sees and adds Layla''s documents');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
UPDATE usra.access_grants SET revoked_at = now(), revoked_by_user_id = :'A' WHERE id = :'grant_docs';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
SELECT t.eq((SELECT count(*) FROM usra.inbox_items WHERE person_id = :'p_layla'), 0, 'after revoke Sara no longer sees Layla''s documents, even the one she uploaded');
COMMIT;

-- =============================================================================
\echo ''
\echo '== (d) audit_events: append-only and hash-chained =='
-- =============================================================================
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
SELECT t.eq((SELECT max(seq) FROM usra.audit_events WHERE household_id = :'hh_huda'), 4, 'Huda''s chain has seq 1..4 (client-supplied seq 999 was ignored)');
SELECT t.ok((SELECT bool_and(occurred_at > '2020-01-01') FROM usra.audit_events WHERE household_id = :'hh_huda'), 'client-supplied occurred_at was ignored');
SELECT t.fails(format($q$UPDATE usra.audit_events SET details = '{"x":1}' WHERE household_id = %L$q$, :'hh_huda'), '42501', 'usra_app cannot UPDATE audit events');
SELECT t.fails(format($q$DELETE FROM usra.audit_events WHERE household_id = %L$q$, :'hh_huda'), '42501', 'usra_app cannot DELETE audit events');
SELECT t.ok(v.ok AND v.rows_checked = 4, 'verify_audit_chain(Huda) = ok over 4 rows') FROM usra.verify_audit_chain(:'hh_huda') v;
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker; SET LOCAL app.user_id = :'H';
SELECT t.fails(format($q$UPDATE usra.audit_events SET action = 'x.y.z' WHERE household_id = %L$q$, :'hh_huda'), '42501', 'usra_worker cannot UPDATE audit events');
SELECT t.fails(format($q$DELETE FROM usra.audit_events WHERE household_id = %L$q$, :'hh_huda'), '42501', 'usra_worker cannot DELETE audit events');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
SELECT t.fails(format($q$SELECT * FROM usra.verify_audit_chain(%L)$q$, :'hh_huda'), '42501', 'a non-owner (Sara) cannot run the verifier on Huda''s household');
COMMIT;
BEGIN; SET LOCAL ROLE usra_ops;
SELECT t.fails('UPDATE usra.audit_events SET action = ''x.y.z''', '42501', 'usra_ops cannot UPDATE audit events');
COMMIT;
BEGIN;
SELECT t.fails('UPDATE usra.audit_events SET action = ''x.y.z''', 'UQ004', 'even a superuser UPDATE is blocked by the append-only trigger');
SELECT t.fails('DELETE FROM usra.audit_events', 'UQ004', 'even a superuser DELETE is blocked by the append-only trigger');
SELECT t.fails('TRUNCATE usra.audit_events', 'UQ004', 'TRUNCATE is blocked');
COMMIT;

-- Tampering needs a superuser to disable triggers; the verifier catches it.
BEGIN; SET LOCAL session_replication_role = replica;
UPDATE usra.audit_events SET details = '{"note": "edited"}' WHERE household_id = :'hh_huda' AND seq = 2;
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
SELECT t.ok(NOT v.ok AND v.first_bad_seq = 2 AND v.problem = 'row content does not match its hash',
            'tampered details on seq 2 detected: ' || v.problem) FROM usra.verify_audit_chain(:'hh_huda') v;
COMMIT;
-- A smarter attacker also recomputes that row's hash: the next link breaks.
BEGIN; SET LOCAL session_replication_role = replica;
UPDATE usra.audit_events a SET details = '{"note": "edited"}' WHERE household_id = :'hh_ahmed' AND seq = 1;
UPDATE usra.audit_events a SET row_hash = usra.audit_event_digest(a) WHERE household_id = :'hh_ahmed' AND seq = 1;
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT t.ok(NOT v.ok AND v.first_bad_seq = 2, 're-hashed tampered row detected at the next link: seq ' || v.first_bad_seq || ' ' || v.problem)
FROM usra.verify_audit_chain(:'hh_ahmed') v;
COMMIT;
-- Deleting a row from the middle leaves a gap.
BEGIN; SET LOCAL session_replication_role = replica;
DELETE FROM usra.audit_events WHERE household_id = :'hh_omar' AND seq = 2;
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O';
SELECT t.ok(NOT v.ok AND v.first_bad_seq = 3, 'deleted middle row detected: ' || v.problem) FROM usra.verify_audit_chain(:'hh_omar') v;
COMMIT;
-- ops can verify without an acting user
BEGIN; SET LOCAL ROLE usra_ops;
SELECT t.ok(NOT v.ok, 'ops role can run the verifier (Huda chain still reports tampering)') FROM usra.verify_audit_chain(:'hh_huda') v;
COMMIT;

-- =============================================================================
\echo ''
\echo '== (e) plan limits: profiles, co-managers, Inbox quota =='
-- =============================================================================
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
SELECT t.fails(format($q$INSERT INTO usra.persons (household_id, managed_by_user_id, display_name, created_by_user_id)
  VALUES (%L, %L, 'Second profile', %L)$q$, :'hh_huda', :'H', :'H'), 'UQ002', 'Individual plan: a 2nd profile is rejected');
SELECT t.fails(format($q$INSERT INTO usra.household_members (household_id, user_id, role) VALUES (%L, %L, 'co_manager')$q$, :'hh_huda', :'S'),
  '42501', 'the app cannot add a member directly (they must accept an invitation)');
COMMIT;
BEGIN; SET LOCAL ROLE usra_ops;
SELECT t.fails(format($q$INSERT INTO usra.household_members (household_id, user_id, role) VALUES (%L, %L, 'co_manager')$q$, :'hh_huda', :'S'),
  'UQ002', 'Individual plan: a co-manager is rejected');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE household_id = :'hh_ahmed'), 3, 'Family household starts with 3 profiles (Ahmed, Noor, Layla)');
INSERT INTO usra.persons (household_id, managed_by_user_id, display_name, is_minor, created_by_user_id) VALUES
  (:'hh_ahmed', :'A', 'Yusuf', true, :'A'), (:'hh_ahmed', :'A', 'Maryam', true, :'A'), (:'hh_ahmed', :'A', 'Grandpa', false, :'A');
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE household_id = :'hh_ahmed'), 6, 'Family plan: profiles 4-6 accepted');
SELECT t.fails(format($q$INSERT INTO usra.persons (household_id, managed_by_user_id, display_name, created_by_user_id)
  VALUES (%L, %L, 'Seventh', %L)$q$, :'hh_ahmed', :'A', :'A'), 'UQ002', 'Family plan: a 7th profile is rejected');
UPDATE usra.persons SET archived_at = now() WHERE household_id = :'hh_ahmed' AND display_name = 'Grandpa';
INSERT INTO usra.persons (household_id, managed_by_user_id, display_name, created_by_user_id) VALUES (:'hh_ahmed', :'A', 'Aunt', :'A');
SELECT 'PASS: archiving a profile frees a slot';
COMMIT;
BEGIN; SET LOCAL ROLE usra_ops;
INSERT INTO usra.users (id, phone_e164) SELECT ('c0000000-0000-4000-8000-00000000000' || g)::uuid, '+9745550010' || g FROM generate_series(1, 5) g;
INSERT INTO usra.household_members (household_id, user_id, role)
SELECT :'hh_ahmed', ('c0000000-0000-4000-8000-00000000000' || g)::uuid, 'co_manager' FROM generate_series(1, 4) g;
SELECT t.fails(format($q$INSERT INTO usra.household_members (household_id, user_id, role) VALUES (%L, 'c0000000-0000-4000-8000-000000000005', 'co_manager')$q$, :'hh_ahmed'),
  'UQ002', 'Family plan: 5 co-managers fit, a 6th is rejected');
DELETE FROM usra.household_members WHERE household_id = :'hh_ahmed' AND user_id::text LIKE 'c0000000%';
SELECT t.fails(format($q$UPDATE usra.households SET plan = 'individual' WHERE id = %L$q$, :'hh_ahmed'), 'UQ002', 'downgrading Family -> Individual with 6 profiles is rejected');
UPDATE usra.households SET plan = 'family' WHERE id = :'hh_huda';
SELECT 'PASS: upgrading Individual -> Family is a plan change only (no data moves)';
UPDATE usra.households SET plan = 'individual' WHERE id = :'hh_huda';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O';
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
SELECT :'hh_omar', :'p_omar', :'O', 'camera', :'hh_omar' || '/inbox/q' || g || '.jpg', 'image/jpeg', 100, sha256(g::text::bytea)
FROM generate_series(2, 5) g;
SELECT t.eq((SELECT used FROM usra.usage_counters WHERE household_id = :'hh_omar' AND metric = 'inbox_docs'), 5, 'Free plan: 5 Inbox documents this month');
SELECT t.fails(format($q$INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
  VALUES (%L, %L, %L, 'camera', %L, 'image/jpeg', 1, sha256('6'))$q$, :'hh_omar', :'p_omar', :'O', :'hh_omar' || '/inbox/q6.jpg'), 'UQ001', 'Free plan: the 6th Inbox document this month is rejected');
SELECT t.fails(format($q$SELECT usra.consume_quota(%L, 'usra_tasks')$q$, :'hh_omar'), 'UQ001', 'Free plan: Usra tasks quota is 0');
SELECT t.fails(format($q$SELECT usra.consume_quota(%L, 'inbox_docs')$q$, :'hh_huda'), '42501', 'Omar cannot spend Huda''s quota');
COMMIT;

-- =============================================================================
\echo ''
\echo '== (f) provenance: a fact must match its source''s household, person and approval =='
-- (as usra_ops, i.e. with RLS bypassed: these are plain database constraints)
-- =============================================================================
BEGIN; SET LOCAL ROLE usra_ops;
-- an approved item of Huda's that has no fact yet
UPDATE usra.extracted_items SET review_status = 'approved', reviewed_by_user_id = :'H', reviewed_at = now() WHERE id = :'ex_huda_appt';
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
  VALUES (%L, %L, %L, 'appointment', '{}', %L)$q$, :'hh_sara', :'p_sara', :'ex_huda_appt', :'S'), '23503',
  'fact in Sara''s household/person from Huda''s extracted item');
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
  VALUES (%L, %L, %L, 'appointment', '{}', %L)$q$, :'hh_huda', :'p_sara', :'ex_huda_appt', :'H'), '23503',
  'fact in Huda''s household but for Sara''s person');
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
  VALUES (%L, %L, %L, 'contact', '{}', %L)$q$, :'hh_ahmed', :'p_ahmed', :'ex_layla2', :'A'), '23503',
  'same household, different person (Ahmed) than the source (Layla)');
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
  VALUES (%L, %L, %L, 'contact', '{}', %L)$q$, :'hh_ahmed', :'p_layla', :'ex_layla2', :'A'), '23503',
  'fact from an extracted item still pending review');
SELECT t.fails(format($q$INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id)
  VALUES (%L, %L, %L, 'medication', '{}', %L)$q$, :'hh_huda', :'p_huda', :'ex_huda_med', :'H'), '23505',
  'a second fact from the same extracted item');
SELECT t.fails(format($q$INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version)
  VALUES (%L, %L, %L, 'contact', '{}', 1, 'q', 0.5, 'v')$q$, :'hh_ahmed', :'inbox_layla', :'p_ahmed'), '23503',
  'an extracted item for a different person than its inbox item');
SELECT t.fails(format($q$INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version)
  VALUES (%L, %L, NULL, 'contact', '{}', 1, 'q', 0.5, 'v')$q$, :'hh_sara', :'inbox_huda'), '23503',
  'an extracted item in a different household than its inbox item');
SELECT t.fails(format($q$UPDATE usra.extracted_items SET review_status = 'rejected' WHERE id = %L$q$, :'ex_layla'), '23503',
  'an approved item backing a fact cannot be un-approved');
SELECT t.fails(format($q$UPDATE usra.extracted_items SET payload = '{"vaccine": "edited"}' WHERE id = %L$q$, :'ex_layla'), 'UQ006',
  'a reviewed extracted item''s payload/quote is frozen');
SELECT t.fails(format($q$UPDATE usra.inbox_items SET person_id = %L WHERE id = %L$q$, :'p_ahmed', :'inbox_layla'), '23503',
  'refiling a document whose facts are approved is blocked');
UPDATE usra.inbox_items SET person_id = :'p_ahmed' WHERE id = :'inbox_layla2';
SELECT t.eq((SELECT count(*) FROM usra.extracted_items WHERE id = :'ex_layla2' AND person_id = :'p_ahmed'), 1,
  'refiling a document with only drafts cascades the new person to its drafts');
COMMIT;

-- =============================================================================
\echo ''
\echo '== smoke: status machine, supplies, search, chat, worker sweeps, auth lookups =='
-- =============================================================================
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O';
SELECT t.fails(format($q$UPDATE usra.inbox_items SET status = 'filed' WHERE object_key = %L$q$, :'hh_omar' || '/inbox/o1.jpg'), 'UQ003',
  'Inbox status cannot jump received -> filed');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'H';
SELECT t.ok((SELECT runs_out_on FROM usra.supplies WHERE id = :'supply_huda') = DATE '2026-12-31', 'supplies.runs_out_on = 2026-12-01 + 30/1 days = 2026-12-31');
SELECT t.eq((SELECT count(*) FROM usra.document_chunks WHERE search_tsv @@ websearch_to_tsquery('english', 'amlodipine tablets')), 1, 'English full-text finds the chunk (stemmed: tablets)');
INSERT INTO usra.chat_threads (household_id, user_id, person_id, title) VALUES (:'hh_huda', :'H', :'p_huda', 'My meds') RETURNING id AS thread_huda \gset
INSERT INTO usra.chat_messages (household_id, thread_id, role, content, route) VALUES (:'hh_huda', :'thread_huda', 'assistant', 'You take Amlodipine 5 mg, one tablet in the morning.', 'record_question') RETURNING id AS msg_huda \gset
INSERT INTO usra.chat_message_citations (household_id, message_id, ordinal, passport_fact_id, quote) VALUES (:'hh_huda', :'msg_huda', 1, :'fact_huda', 'Amlodipine 5 mg - one tablet in the morning');
INSERT INTO usra.chat_message_citations (household_id, message_id, ordinal, chunk_id, quote)
SELECT :'hh_huda', :'msg_huda', 2, id, 'one tablet in the morning' FROM usra.document_chunks WHERE inbox_item_id = :'inbox_huda' AND chunk_index = 0;
SELECT t.eq((SELECT count(*) FROM usra.chat_message_citations WHERE message_id = :'msg_huda'), 2, 'chat answer stored with 2 citations (fact + chunk)');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O';
SELECT t.eq((SELECT count(*) FROM usra.chat_messages), 0, 'Omar sees no one else''s chat');
INSERT INTO usra.chat_threads (household_id, user_id, title) VALUES (:'hh_omar', :'O', 'x') RETURNING id AS thread_omar \gset
INSERT INTO usra.chat_messages (household_id, thread_id, role, content) VALUES (:'hh_omar', :'thread_omar', 'assistant', 'x') RETURNING id AS msg_omar \gset
SELECT t.fails(format($q$INSERT INTO usra.chat_message_citations (household_id, message_id, ordinal, passport_fact_id, quote) VALUES (%L, %L, 1, %L, 'q')$q$,
  :'hh_omar', :'msg_omar', :'fact_huda'), '42501', 'Omar cannot cite Huda''s passport fact');
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker;
SELECT t.ok(EXISTS (SELECT 1 FROM usra.due_timeline_events('2027-12-31') d WHERE d.person_id = :'p_huda' AND d.act_as_user_id = :'H'),
  'worker sweep finds Huda''s due event and whom to act as');
SELECT t.ok(EXISTS (SELECT 1 FROM usra.supplies_running_out('2027-01-07') s WHERE s.supply_id = :'supply_huda'), 'worker sweep finds supplies running out');
SELECT t.eq((SELECT count(*) FROM usra.timeline_events), 0, 'the sweep itself returns ids only; reading still needs an acting user');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.ok(usra.auth_find_user_by_phone('+97455500001') = :'H', 'pre-login phone lookup works without an acting user');
COMMIT;

\echo ''
\echo 'ALL TESTS PASSED'
