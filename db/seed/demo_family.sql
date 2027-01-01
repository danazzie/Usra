-- =============================================================================
-- Usra · demo family (FICTIONAL). Loaded by scripts/db.sh setup / reset.
-- Sara (signs in as sara@usra-demo.test) manages her son Omar (6). Her mother
-- Huda ("Mama", mama@usra-demo.test) has her own login and shares with Sara.
-- Dates are relative to the day the seed runs, in Qatar time. The accounts and the household
-- are kept when the live demo is refreshed (server/src/demo-refresh.ts), hence ON CONFLICT.
-- Runs as the admin (RLS bypassed); the schema's triggers and checks still apply.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL TimeZone = 'Asia/Qatar';

\set sara '5a5a0000-0000-4000-8000-000000000001'
\set mama '5a5a0000-0000-4000-8000-000000000002'
\set hh   '5a5a0000-0000-4000-8000-0000000000aa'
\set p_sara '5a5a0000-0000-4000-8000-0000000000b1'
\set p_omar '5a5a0000-0000-4000-8000-0000000000b2'
\set p_mama '5a5a0000-0000-4000-8000-0000000000b3'

INSERT INTO usra.users (id, email, email_verified_at, display_name) VALUES
  (:'sara', 'sara@usra-demo.test', now(), 'Sara'),
  (:'mama', 'mama@usra-demo.test', now(), 'Huda')
ON CONFLICT (id) DO UPDATE SET email = excluded.email, email_verified_at = excluded.email_verified_at, display_name = excluded.display_name;
INSERT INTO usra.households (id, name, plan, country_code, timezone, created_by_user_id)
VALUES (:'hh', 'Sara''s family', 'family', 'QA', 'Asia/Qatar', :'sara')
ON CONFLICT (id) DO UPDATE SET name = excluded.name, plan = excluded.plan, country_code = excluded.country_code, timezone = excluded.timezone;
INSERT INTO usra.household_members (household_id, user_id, role, invited_by_user_id) VALUES
  (:'hh', :'sara', 'owner', NULL), (:'hh', :'mama', 'member', :'sara');
INSERT INTO usra.persons (id, household_id, user_id, managed_by_user_id, display_name, relationship, date_of_birth, sex, residence_country, is_minor, created_by_user_id) VALUES
  (:'p_sara', :'hh', :'sara', NULL, 'Sara', 'self', '1991-05-12', 'female', 'QA', false, :'sara'),
  (:'p_omar', :'hh', NULL, :'sara', 'Omar', 'son', (current_date - interval '6 years 2 months')::date, 'male', 'QA', true, :'sara'),
  (:'p_mama', :'hh', :'mama', NULL, 'Mama', 'mother', '1958-03-03', 'female', 'QA', false, :'mama');

-- Mama shares everything with Sara (she agreed in October).
INSERT INTO usra.access_grants (household_id, person_id, grantee_user_id, scopes, granted_by_user_id, created_at)
VALUES (:'hh', :'p_mama', :'sara',
        ARRAY['view_passport', 'view_documents', 'manage_timeline', 'request_actions', 'approve_actions', 'act_by_phone', 'share_insurance_card'],
        :'mama', now() - interval '70 days');

-- Allergies typed in by Sara. Mama's are not recorded yet, on purpose.
INSERT INTO usra.passport_facts (household_id, person_id, kind, value, approved_by_user_id) VALUES
  (:'hh', :'p_sara', 'allergy', '{"name": "Penicillin", "reaction": "Rash"}', :'sara'),
  (:'hh', :'p_omar', 'allergy', '{"none_known": true}', :'sara');

INSERT INTO usra.coverages (household_id, person_id, insurer_name, plan_name, member_number, valid_from, valid_until, created_by_user_id) VALUES
  (:'hh', :'p_sara', 'Doha Health Plus', 'Family Gold', 'DHP 4471 0932 18', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year - 1 day')::date, :'sara'),
  (:'hh', :'p_omar', 'Doha Health Plus', 'Family Gold', 'DHP 4471 0932 20', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year - 1 day')::date, :'sara'),
  (:'hh', :'p_mama', 'Doha Health Plus', 'Senior Silver', 'DHP 3310 5521 07', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year - 1 day')::date, :'mama');

INSERT INTO usra.timeline_events (household_id, person_id, kind, title, location, starts_at, ends_at, recurrence_rule, next_occurrence_at, created_by_user_id) VALUES
  (:'hh', :'p_sara', 'appointment', 'Annual check-up', 'Al Wakra Health Centre', current_date + 3 + time '10:00', current_date + 3 + time '10:45', NULL, current_date + 3 + time '10:00', :'sara'),
  (:'hh', :'p_mama', 'follow_up', 'Eye clinic follow-up', 'Doha Eye Clinic', current_date + 5 + time '09:30', current_date + 5 + time '10:15', NULL, current_date + 5 + time '09:30', :'mama'),
  (:'hh', :'p_mama', 'appointment', 'Hearing aid service', 'Pearl Hearing Care', current_date + time '11:00', current_date + time '11:30', NULL, current_date + time '11:00', :'mama'),
  (:'hh', :'p_omar', 'other', 'Swimming', 'Aspire Aquatics', current_date + 2 + time '17:00', current_date + 2 + time '18:00', 'FREQ=WEEKLY', current_date + 2 + time '17:00', :'sara');

INSERT INTO usra.supplies (household_id, person_id, kind, name, directions_as_written, unit, quantity, use_per_day, last_filled, expires_on, created_by_user_id) VALUES
  (:'hh', :'p_mama', 'medicine', 'Amlodipine 5 mg', 'One tablet in the morning', 'tablets', 30, 1, current_date - 27, current_date + 300, :'mama'),
  (:'hh', :'p_sara', 'contact_lenses', 'Monthly contact lenses', NULL, 'pairs', 6, 0.0333, current_date - 170, current_date + 400, :'sara'),
  (:'hh', :'p_mama', 'hearing_aid_service', 'Hearing aid batteries', NULL, 'batteries', 24, 0.2, current_date - 60, current_date + 700, :'mama');

INSERT INTO usra.audit_events (household_id, actor_kind, actor_user_id, action, details)
VALUES (:'hh', 'system', NULL, 'demo.seeded', '{"fictional": true}');
COMMIT;
