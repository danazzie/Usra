-- =============================================================================
-- Usra · tests for 0004_leave_household.sql: records move with the person
-- Run on its own SCRATCH database after 0001, 0003 and 0004, as a superuser:
--   psql -X -v ON_ERROR_STOP=1 -At -d <scratch_db> -f db/tests/leave_household_test.sql
-- =============================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned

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

-- Rows about a set of people, per table, as the current role sees them.
CREATE FUNCTION t.rows_about(p_persons uuid[]) RETURNS TABLE (tbl text, n bigint, households bigint)
LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.table_name FROM information_schema.columns c
           WHERE c.table_schema = 'usra' AND c.column_name = 'person_id' AND c.table_name <> 'audit_events'
             AND c.table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'usra')
             AND c.table_name IN (SELECT table_name FROM information_schema.columns
                                  WHERE table_schema = 'usra' AND column_name = 'household_id')
           ORDER BY 1 LOOP
    tbl := r.table_name;
    EXECUTE format('SELECT count(*), count(DISTINCT household_id) FROM usra.%I WHERE person_id = ANY ($1)', r.table_name)
      INTO n, households USING p_persons;
    RETURN NEXT;
  END LOOP;
END $$;

\set A 'b0000000-0000-4000-8000-000000000001'
\set N 'b0000000-0000-4000-8000-000000000002'
\set M 'b0000000-0000-4000-8000-000000000003'
\set O 'b0000000-0000-4000-8000-000000000004'
\set S 'b0000000-0000-4000-8000-000000000005'
\set Z 'b0000000-0000-4000-8000-000000000006'

\echo '== setup: one family (Ahmed, Noor, Mama, Omar with his son Sami, Zaid without a profile) and Sara =='
BEGIN; SET LOCAL ROLE usra_ops;
INSERT INTO usra.users (id, phone_e164, phone_verified_at, display_name)
SELECT ('b0000000-0000-4000-8000-00000000000' || g)::uuid, '+9745560000' || g, now(), (ARRAY['Ahmed','Noor','Mama','Omar','Sara','Zaid'])[g]
FROM generate_series(1, 6) g;
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT usra.create_household('Ahmed family', 'QA', 'Ahmed') AS hh \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
SELECT usra.create_household('Sara', 'QA', 'Sara') AS hh_s \gset
SELECT id AS p_s FROM usra.persons WHERE user_id = :'S' \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_ops; UPDATE usra.households SET plan = 'family' WHERE id = :'hh'; COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
INSERT INTO usra.household_invitations (household_id, role, token_sha256, invited_by_user_id, expires_at)
SELECT :'hh', CASE WHEN g = 2 THEN 'co_manager' ELSE 'member' END, sha256(('inv' || g)::bytea), :'A', now() + interval '7 days'
FROM generate_series(2, 6) g WHERE g <> 5;
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N'; SELECT usra.accept_household_invitation(sha256('inv2'), 'Noor') \gset j_
SELECT id AS p_n FROM usra.persons WHERE user_id = :'N' \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M'; SELECT usra.accept_household_invitation(sha256('inv3'), 'Mama') \gset j_
SELECT id AS p_m FROM usra.persons WHERE user_id = :'M' \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O'; SELECT usra.accept_household_invitation(sha256('inv4'), 'Omar') \gset j_
SELECT id AS p_o FROM usra.persons WHERE user_id = :'O' \gset
INSERT INTO usra.persons (household_id, managed_by_user_id, display_name, is_minor, created_by_user_id)
VALUES (:'hh', :'O', 'Sami', true, :'O') RETURNING id AS p_sami \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'Z'; SELECT usra.accept_household_invitation(sha256('inv6')) \gset j_
COMMIT;

\echo '== setup: Mama''s records, shared with Noor =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
INSERT INTO usra.inbox_items (household_id, person_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
VALUES (:'hh', :'p_m', :'M', 'camera', :'hh' || '/inbox/lab.pdf', 'application/pdf', 10, sha256('lab')) RETURNING id AS doc \gset
INSERT INTO usra.inbox_items (household_id, uploaded_by_user_id, source_channel, object_key, content_type, byte_size, content_sha256)
VALUES (:'hh', :'M', 'camera', :'hh' || '/inbox/unsorted.jpg', 'image/jpeg', 10, sha256('unsorted')) RETURNING id AS loose \gset
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker; SET LOCAL app.user_id = :'M';
INSERT INTO usra.extracted_items (household_id, inbox_item_id, person_id, kind, payload, source_page, source_quote, confidence, extractor_version)
VALUES (:'hh', :'doc', :'p_m', 'test_result', '{"name": "x"}', 1, 'q', 0.9, 'v') RETURNING id AS ex \gset
INSERT INTO usra.extracted_items (household_id, inbox_item_id, kind, payload, source_page, source_quote, confidence, extractor_version)
VALUES (:'hh', :'loose', 'contact', '{"name": "y"}', 1, 'q', 0.5, 'v');
INSERT INTO usra.document_chunks (household_id, inbox_item_id, person_id, chunk_index, page, content) VALUES (:'hh', :'doc', :'p_m', 0, 1, 'lab result text');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
UPDATE usra.extracted_items SET review_status = 'approved', reviewed_by_user_id = :'M', reviewed_at = now() WHERE id = :'ex';
INSERT INTO usra.passport_facts (household_id, person_id, extracted_item_id, kind, value, approved_by_user_id) VALUES (:'hh', :'p_m', :'ex', 'test_result', '{"name": "x"}', :'M') RETURNING id AS fact \gset
INSERT INTO usra.coverages (household_id, person_id, insurer_name, member_number, card_front_object_key, card_back_object_key, created_by_user_id)
VALUES (:'hh', :'p_m', 'Example insurer', 'M-1', :'hh' || '/cards/f.jpg', :'hh' || '/cards/b.jpg', :'M');
INSERT INTO usra.timeline_events (household_id, person_id, kind, title, starts_at, created_by_user_id) VALUES (:'hh', :'p_m', 'appointment', 'Eye check', now() + interval '3 days', :'M') RETURNING id AS ev \gset
INSERT INTO usra.supplies (household_id, person_id, kind, name, unit, quantity, last_filled, created_by_user_id) VALUES (:'hh', :'p_m', 'medicine', 'Example', 'tablets', 30, current_date, :'M');
INSERT INTO usra.reminders (household_id, person_id, kind, timeline_event_id, due_on, remind_at) VALUES (:'hh', :'p_m', 'appointment', :'ev', current_date + 3, now() + interval '2 days') RETURNING id AS rem \gset
INSERT INTO usra.document_shares (household_id, person_id, token_sha256, created_by_user_id, expires_at) VALUES (:'hh', :'p_m', sha256('share'), :'M', now() + interval '1 day') RETURNING id AS sh \gset
INSERT INTO usra.document_share_items VALUES (:'hh', :'sh', :'doc');
INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id) VALUES (:'hh', :'p_m', :'N', ARRAY['view_passport', 'view_documents'], :'M');
INSERT INTO usra.chat_threads (household_id, user_id, person_id, title) VALUES (:'hh', :'M', :'p_m', 'My results') RETURNING id AS th_m \gset
INSERT INTO usra.chat_messages (household_id, thread_id, role, content) VALUES (:'hh', :'th_m', 'assistant', 'a') RETURNING id AS msg_m \gset
INSERT INTO usra.chat_message_citations (household_id, message_id, ordinal, passport_fact_id, quote) VALUES (:'hh', :'msg_m', 1, :'fact', 'q');
INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, person_id, action) VALUES (:'hh', 'user', :'M', :'p_m', 'passport.viewed');
COMMIT;
-- Noor's general chat cites Mama's record (she was allowed to see it)
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
INSERT INTO usra.chat_threads (household_id, user_id, title) VALUES (:'hh', :'N', 'Family questions') RETURNING id AS th_n \gset
INSERT INTO usra.chat_messages (household_id, thread_id, role, content) VALUES (:'hh', :'th_n', 'assistant', 'a') RETURNING id AS msg_n \gset
INSERT INTO usra.chat_message_citations (household_id, message_id, ordinal, passport_fact_id, quote) VALUES (:'hh', :'msg_n', 1, :'fact', 'q');
INSERT INTO usra.chat_message_citations (household_id, message_id, ordinal, chunk_id, quote)
SELECT :'hh', :'msg_n', 2, id, 'q' FROM usra.document_chunks WHERE inbox_item_id = :'doc';
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
CREATE TEMP TABLE before_m AS SELECT * FROM t.rows_about(ARRAY[:'p_m']::uuid[]);
GRANT SELECT ON before_m TO PUBLIC;
COMMIT;

\echo ''
\echo '== who may remove whom =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.fails(format($q$SELECT usra.remove_household_member(%L, %L)$q$, :'hh', :'O'), '42501', 'a plain member cannot remove anyone');
SELECT t.fails(format($q$DELETE FROM usra.household_members WHERE user_id = %L$q$, :'M'), '42501', 'nobody can leave by deleting their membership (records would be left behind)');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT t.fails(format($q$SELECT usra.remove_household_member(%L, %L)$q$, :'hh', :'A'), 'UQ010', 'whoever started the plan cannot be removed');
SELECT t.fails(format($q$SELECT usra.remove_household_member(%L, %L)$q$, :'hh', :'N'), 'UQ010', 'a manager removes herself by leaving instead');
SELECT t.fails(format($q$SELECT usra.remove_household_member(%L, %L)$q$, :'hh', :'S'), 'UQ010', 'someone outside the plan cannot be removed');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT t.fails(format($q$SELECT usra.leave_household(%L)$q$, :'hh'), 'UQ010', 'whoever started the plan cannot leave while others are in it');
COMMIT;

\echo ''
\echo '== Noor removes Mama: Mama''s records go with her =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT usra.remove_household_member(:'hh', :'M') AS hh_m \gset
SELECT t.ok(:'hh_m' <> :'hh', 'Mama now has a plan of her own');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.ok(NOT EXISTS (
  SELECT 1 FROM before_m b FULL JOIN t.rows_about(ARRAY[:'p_m']::uuid[]) a USING (tbl) WHERE a.n IS DISTINCT FROM b.n),
  'Mama sees every one of her records, as many as before, table by table');
SELECT t.ok((SELECT plan = 'free' FROM usra.households WHERE id = :'hh_m'), 'one profile: the new plan is Free');
SELECT t.ok((SELECT role = 'owner' FROM usra.household_members WHERE household_id = :'hh_m' AND user_id = :'M'), 'and she started it');
SELECT t.eq((SELECT count(*) FROM usra.household_members WHERE household_id = :'hh'), 0, 'she is no longer in the old family');
SELECT t.eq((SELECT count(*) FROM usra.inbox_items WHERE id = :'loose'), 1, 'her unsorted upload came too');
SELECT t.ok((SELECT bool_and(starts_with(object_key, :'hh_m' || '/')) FROM usra.inbox_items), 'her files are filed under her new plan');
UPDATE usra.reminders SET status = 'acknowledged' WHERE id = :'rem';
SELECT t.ok((SELECT status = 'acknowledged' FROM usra.reminders WHERE id = :'rem'), 'her reminders still work');
SELECT t.eq((SELECT count(*) FROM usra.chat_message_citations WHERE message_id = :'msg_m'), 1, 'her own chat keeps its sources');
SELECT t.eq((SELECT count(*) FROM usra.audit_events WHERE person_id = :'p_m' AND action = 'passport.viewed'), 1, 'she still sees the old log entries about her');
SELECT t.ok(v.ok, 'her new plan''s log is intact') FROM usra.verify_audit_chain(:'hh_m') v;
COMMIT;
BEGIN; SET LOCAL ROLE usra_app;
SELECT t.eq((SELECT count(*) FROM usra.open_document_share(sha256('share'))), 1, 'the doctor''s link still opens her document');
COMMIT;
BEGIN; SET LOCAL ROLE usra_ops;
SELECT t.eq((SELECT sum(households) FROM t.rows_about(ARRAY[:'p_m']::uuid[]) WHERE n > 0)::bigint,
            (SELECT count(*) FROM t.rows_about(ARRAY[:'p_m']::uuid[]) WHERE n > 0), 'every table holds her rows in one household only');
SELECT t.eq((SELECT count(*) FROM t.rows_about(ARRAY[:'p_m']::uuid[]) a
             WHERE a.n > 0 AND EXISTS (SELECT 1 FROM usra.persons WHERE id = :'p_m' AND household_id <> :'hh_m')), 0, 'and that household is her new one');
SELECT t.eq((SELECT count(*) FROM usra.document_share_items WHERE share_id = :'sh' AND household_id = :'hh_m'), 1, 'the share moved with its document');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'A';
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE id = :'p_m'), 0, 'the family no longer sees Mama');
SELECT t.eq((SELECT count(*) FROM usra.audit_events WHERE action = 'household.member_removed' AND details ->> 'profiles_moved' = '1'), 1, 'the old family''s log says she was removed');
SELECT t.ok(v.ok, 'and that log is intact') FROM usra.verify_audit_chain(:'hh') v;
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'N';
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_m'), 1, 'Noor still sees what Mama chose to share with her');
SELECT t.eq((SELECT count(*) FROM usra.chat_message_citations WHERE message_id = :'msg_n'), 0, 'Noor''s family chat no longer links into Mama''s record');
SELECT t.eq((SELECT count(*) FROM usra.chat_messages WHERE id = :'msg_n'), 1, 'but the chat itself stays');
COMMIT;

\echo ''
\echo '== files: the worker copies them to their new place =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.fails('SELECT count(*) FROM usra.storage_moves', '42501', 'the app cannot read the file-move list');
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker;
SELECT t.eq((SELECT count(*) FROM usra.pending_storage_moves() WHERE starts_with(from_key, :'hh' || '/') AND starts_with(to_key, :'hh_m' || '/')), 4,
  'four files to copy: two uploads and both sides of the insurance card');
SELECT t.ok(usra.finish_storage_move(move_id), 'the worker marks a copy done') FROM usra.pending_storage_moves(1);
SELECT t.eq((SELECT count(*) FROM usra.pending_storage_moves()), 3, 'three left');
COMMIT;

\echo ''
\echo '== Omar leaves with his son; Zaid, who has no profile, leaves =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'O';
SELECT usra.leave_household(:'hh') AS hh_o \gset
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE household_id = :'hh_o' AND id IN (:'p_o', :'p_sami')), 2, 'Omar and the son he manages moved together');
SELECT t.ok((SELECT plan = 'family' FROM usra.households WHERE id = :'hh_o'), 'two profiles: the smallest plan that holds them is Family');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'Z';
SELECT t.ok(usra.leave_household(:'hh') IS NULL, 'Zaid had nothing to move');
SELECT t.eq((SELECT count(*) FROM usra.households), 0, 'and he is in no plan now');
COMMIT;

\echo ''
\echo '== Mama joins Sara''s plan and moves her records into it =='
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
INSERT INTO usra.household_invitations (household_id, token_sha256, invited_by_user_id, expires_at) VALUES (:'hh_s', sha256('inv-sara'), :'S', now() + interval '1 day');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.fails(format($q$SELECT usra.leave_household(%L, %L)$q$, :'hh_m', :'hh_s'), '42501', 'she cannot move into a plan she has not joined');
SELECT usra.accept_household_invitation(sha256('inv-sara'), 'Mama') \gset j_
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE user_id = :'M'), 1, 'joining does not create a second profile for her');
SELECT t.fails(format($q$SELECT usra.leave_household(%L, %L)$q$, :'hh_m', :'hh_s'), 'UQ002', 'Sara''s Free plan has no room: the move is refused');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.ok((SELECT household_id = :'hh_m' FROM usra.persons WHERE id = :'p_m'), 'a refused move changes nothing');
COMMIT;
BEGIN; SET LOCAL ROLE usra_ops; UPDATE usra.households SET plan = 'family' WHERE id = :'hh_s'; COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'M';
SELECT t.ok(usra.leave_household(:'hh_m', :'hh_s') = :'hh_s', 'once Sara is on Family, Mama moves in');
SELECT t.ok(NOT EXISTS (
  SELECT 1 FROM before_m b FULL JOIN t.rows_about(ARRAY[:'p_m']::uuid[]) a USING (tbl) WHERE a.n IS DISTINCT FROM b.n),
  'all her records arrived again');
COMMIT;
BEGIN; SET LOCAL ROLE usra_app; SET LOCAL app.user_id = :'S';
SELECT t.eq((SELECT count(*) FROM usra.persons WHERE id = :'p_m'), 1, 'Sara sees Mama in her plan');
SELECT t.eq((SELECT count(*) FROM usra.passport_facts WHERE person_id = :'p_m'), 0, 'but not Mama''s records');
COMMIT;
BEGIN; SET LOCAL ROLE usra_worker;
SELECT t.eq((SELECT count(*) FROM usra.pending_storage_moves() WHERE starts_with(to_key, :'hh_s' || '/')), 4, 'the files are queued again for the new place');
COMMIT;

\echo ''
\echo 'ALL TESTS PASSED'
