-- =============================================================================
-- Usra · more of the demo family (FICTIONAL). Loaded last, after demo_guidance.sql.
-- Adds baby Layla, fuller histories, a busier calendar, and tasks at different stages.
-- Left out of the eval copy of the database (usra_eval), so saved eval scores stay
-- comparable: see scripts/db.sh.
-- Every row has a fixed id and is skipped if it exists, so this can be run again.
-- No value here is advice: readings are "as written" on made-up reports.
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
\set p_layla '5a5a0000-0000-4000-8000-0000000000b4'

-- The same id every time for the same name, in the standard (version 4) format the API checks for.
CREATE OR REPLACE FUNCTION pg_temp.demo_id(name text) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT overlay(overlay(md5(name) placing '4' from 13) placing 'a' from 17)::uuid $$;

-- ---------- Layla, 11 months ----------
INSERT INTO usra.persons (id, household_id, user_id, managed_by_user_id, display_name, relationship, date_of_birth, sex, residence_country, is_minor, created_by_user_id) VALUES
  (:'p_layla', :'hh', NULL, :'sara', 'Layla', 'daughter', (current_date - interval '11 months 8 days')::date, 'female', 'QA', true, :'sara')
ON CONFLICT (id) DO NOTHING;
INSERT INTO usra.coverages (id, household_id, person_id, insurer_name, plan_name, member_number, valid_from, valid_until, created_by_user_id) VALUES
  (pg_temp.demo_id('more:cover:layla'), :'hh', :'p_layla', 'Doha Health Plus', 'Family Gold', 'DHP 4471 0932 21', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year - 1 day')::date, :'sara')
ON CONFLICT (id) DO NOTHING;

-- Mama has her own policy. It ends soon, so there is a renewal to be reminded of whatever the date is.
UPDATE usra.coverages SET valid_from = (current_date + 24 - interval '1 year')::date, valid_until = current_date + 24
 WHERE household_id = :'hh' AND person_id = :'p_mama' AND valid_until <> current_date + 24;

WITH layla AS (SELECT date_of_birth AS dob FROM usra.persons WHERE id = :'p_layla')
INSERT INTO usra.passport_facts (id, household_id, person_id, kind, value, origin, approved_by_user_id, medical_field, prevention_code, occurred_on, approved_at)
SELECT pg_temp.demo_id('more:vaccine:layla:' || v.code), :'hh', :'p_layla', 'immunisation_record', jsonb_build_object('label', v.label, 'place', v.place),
       'self_entered', :'sara', 'paediatrics', v.code, (layla.dob + v.age)::date, now() - interval '30 days'
FROM layla, (VALUES
  ('hepatitis_b_birth', 'Hepatitis B, first dose',            'Al Wakra Hospital (demo)',                    interval '0 days'),
  ('hexa_1',            '6-in-1 (DTaP-IPV-Hib-HepB), dose 1', 'Al Wakra Family Health Centre (demo)', interval '2 months'),
  ('hexa_2',            '6-in-1 (DTaP-IPV-Hib-HepB), dose 2', 'Al Wakra Family Health Centre (demo)', interval '4 months'),
  ('hexa_3',            '6-in-1 (DTaP-IPV-Hib-HepB), dose 3', 'Al Wakra Family Health Centre (demo)', interval '6 months')
) AS v(code, label, place, age)
ON CONFLICT (id) DO NOTHING;

-- ---------- Records for everyone ----------
INSERT INTO usra.passport_facts (id, household_id, person_id, kind, value, origin, approved_by_user_id, medical_field, result_type, occurred_on, approved_at)
SELECT pg_temp.demo_id('more:fact:' || v.key), :'hh', v.person::uuid, v.kind, v.value::jsonb, 'self_entered', v.by_user::uuid, v.field, v.result_type,
       current_date - v.days_ago, now() - make_interval(days => greatest(coalesce(v.days_ago, 30) - 1, 0))
FROM (VALUES
  ('layla-egg',     :'p_layla', :'sara', 'allergy',     '{"name": "Egg", "reaction": "Hives around the mouth"}', 'paediatrics', NULL, NULL::int),
  ('layla-9m',      :'p_layla', :'sara', 'visit',       '{"label": "Nine-month well-baby visit", "place": "Al Nakheel Paediatrics (demo)", "details": "Seen by Dr. Rana Haddad. Weight 8.6 kg, length 71 cm."}', 'paediatrics', NULL, 62),
  ('layla-hearing', :'p_layla', :'sara', 'test_result', '{"label": "Newborn hearing screen", "place": "Al Wakra Hospital (demo)", "details": "As written: pass, both ears."}', 'ear_nose_throat', 'hearing_test', 338),
  ('layla-skin',    :'p_layla', :'sara', 'visit',       '{"label": "Dry skin on the arms", "place": "Al Nakheel Paediatrics (demo)", "details": "Seen by Dr. Rana Haddad."}', 'dermatology', NULL, 27),
  ('omar-asthma',   :'p_omar',  :'sara', 'condition',   '{"name": "Mild asthma", "label": "Mild asthma"}', 'paediatrics', NULL, NULL),
  ('omar-arm',      :'p_omar',  :'sara', 'visit',       '{"label": "Fall at the playground", "place": "Al Wakra Hospital (demo)", "details": "Left wrist checked. Splint for two weeks."}', 'orthopaedics', NULL, 310),
  ('omar-xray',     :'p_omar',  :'sara', 'test_result', '{"label": "Left wrist X-ray", "place": "Al Wakra Hospital (demo)", "details": "As written: no fracture seen."}', 'orthopaedics', 'imaging', 310),
  ('omar-school',   :'p_omar',  :'sara', 'check_up',    '{"label": "School entry health check", "place": "Al Wakra Family Health Centre (demo)", "details": "Height 116 cm, weight 21 kg."}', 'paediatrics', NULL, 125),
  ('sara-vitd',     :'p_sara',  :'sara', 'test_result', '{"label": "Vitamin D", "place": "Corniche Medical Laboratory (demo)", "details": "As written: 24 ng/mL (reference range on the report: 30 to 100)."}', 'general', 'blood_test', 41),
  ('sara-ferritin', :'p_sara',  :'sara', 'test_result', '{"label": "Ferritin", "place": "Corniche Medical Laboratory (demo)", "details": "As written: 18 ng/mL (reference range on the report: 15 to 150)."}', 'general', 'blood_test', 41),
  ('sara-mole',     :'p_sara',  :'sara', 'visit',       '{"label": "Skin check", "place": "West Bay Family Clinic (demo)", "details": "Seen by Dr. Lina Saab. Photos kept for comparison."}', 'dermatology', NULL, 96),
  ('sara-layla',    :'p_sara',  :'sara', 'visit',       '{"label": "Six-week check after birth", "place": "Al Wakra Hospital (demo)"}', 'gynaecology', NULL, 300),
  ('mama-chol',     :'p_mama',  :'mama', 'condition',   '{"name": "High cholesterol", "label": "High cholesterol"}', 'cardiology', NULL, NULL),
  ('mama-knee',     :'p_mama',  :'mama', 'condition',   '{"name": "Osteoarthritis, right knee", "label": "Osteoarthritis, right knee"}', 'orthopaedics', NULL, NULL),
  ('mama-lipids',   :'p_mama',  :'mama', 'test_result', '{"label": "Cholesterol panel", "place": "Corniche Medical Laboratory (demo)", "details": "As written: LDL 2.8 mmol/L, HDL 1.4 mmol/L, total 4.9 mmol/L."}', 'cardiology', 'blood_test', 48),
  ('mama-hba1c',    :'p_mama',  :'mama', 'test_result', '{"label": "HbA1c", "place": "Corniche Medical Laboratory (demo)", "details": "As written: 5.6% (reference range on the report: below 5.7%)."}', 'endocrinology', 'blood_test', 48),
  ('mama-kidney',   :'p_mama',  :'mama', 'test_result', '{"label": "Kidney function", "place": "Corniche Medical Laboratory (demo)", "details": "As written: creatinine 71 µmol/L, eGFR 82."}', 'general', 'blood_test', 48),
  ('mama-kneexray', :'p_mama',  :'mama', 'test_result', '{"label": "Right knee X-ray", "place": "Pearl Family Clinic (demo)"}', 'orthopaedics', 'imaging', 180),
  ('mama-audio',    :'p_mama',  :'mama', 'test_result', '{"label": "Hearing test", "place": "Pearl Hearing Care (demo)", "details": "Hearing aids adjusted the same day."}', 'ear_nose_throat', 'hearing_test', 190),
  ('mama-cardio',   :'p_mama',  :'mama', 'visit',       '{"label": "Heart clinic visit", "place": "Pearl Family Clinic (demo)", "details": "Seen by Dr. Karim Nasser. Blood pressure at the visit, as written: 128/78."}', 'cardiology', NULL, 95),
  ('mama-physio',   :'p_mama',  :'mama', 'visit',       '{"label": "Physiotherapy, first session", "place": "Aspire Physio (demo)", "details": "Six sessions planned for the right knee."}', 'physiotherapy', NULL, 12)
) AS v(key, person, by_user, kind, value, field, result_type, days_ago)
ON CONFLICT (id) DO NOTHING;

-- ---------- Calendar ----------
INSERT INTO usra.timeline_events (id, household_id, person_id, kind, title, location, starts_at, ends_at, recurrence_rule, next_occurrence_at, status, created_by_user_id)
SELECT pg_temp.demo_id('more:event:' || v.key), :'hh', v.person::uuid, v.kind, v.title, v.place, current_date + v.day + v.from_t, current_date + v.day + v.to_t,
       v.rule, CASE WHEN v.status = 'scheduled' THEN current_date + v.day + v.from_t END, v.status, v.by_user::uuid
FROM (VALUES
  ('layla-ointment', :'p_layla', :'sara', 'appointment', 'Skin review',                 'Al Nakheel Paediatrics', 1,  time '16:30', time '16:50', NULL, 'scheduled'),
  ('layla-nursery',  :'p_layla', :'sara', 'other',       'Nursery settling-in morning', 'Little Dhow Nursery',    4,  time '08:30', time '10:00', NULL, 'scheduled'),
  ('omar-asthma',    :'p_omar',  :'sara', 'follow_up',   'Asthma review',               'Al Nakheel Paediatrics', 9,  time '15:30', time '16:00', NULL, 'scheduled'),
  ('omar-football',  :'p_omar',  :'sara', 'other',       'Football practice',           'Al Wakra Sports Club',   4,  time '17:30', time '18:30', 'FREQ=WEEKLY', 'scheduled'),
  ('mama-physio',    :'p_mama',  :'mama', 'appointment', 'Physiotherapy for her knee',  'Aspire Physio',          2,  time '10:00', time '10:45', 'FREQ=WEEKLY', 'scheduled'),
  ('mama-bloods',    :'p_mama',  :'mama', 'appointment', 'Fasting blood test',          'Corniche Medical Laboratory', 12, time '07:30', time '07:45', NULL, 'scheduled'),
  ('mama-walk',      :'p_mama',  :'mama', 'other',       'Walking group',               'Al Wakra Corniche',      0,  time '07:00', time '08:00', NULL, 'done'),
  ('sara-dentist',   :'p_sara',  :'sara', 'appointment', 'Dental cleaning',             'Smile Dental Doha',      16, time '12:30', time '13:15', NULL, 'scheduled')
) AS v(key, person, by_user, kind, title, place, day, from_t, to_t, rule, status)
ON CONFLICT (id) DO NOTHING;

-- ---------- Medicines and supplies ----------
INSERT INTO usra.supplies (id, household_id, person_id, kind, name, directions_as_written, unit, quantity, use_per_day, last_filled, expires_on, created_by_user_id) VALUES
  (pg_temp.demo_id('more:supply:layla-d'),      :'hh', :'p_layla', 'medicine', 'Vitamin D drops', 'Once a day, as shown on the bottle', 'days', 90, 1, current_date - 84, current_date + 210, :'sara'),
  (pg_temp.demo_id('more:supply:omar-inhaler'), :'hh', :'p_omar',  'medicine', 'Blue reliever inhaler', 'As shown on the asthma plan', 'inhaler', 1, NULL, current_date - 150, current_date + 24, :'sara'),
  (pg_temp.demo_id('more:supply:mama-statin'),  :'hh', :'p_mama',  'medicine', 'Atorvastatin 20 mg', 'One tablet in the evening', 'tablets', 90, 1, current_date - 48, current_date + 400, :'mama'),
  (pg_temp.demo_id('more:supply:sara-iron'),    :'hh', :'p_sara',  'medicine', 'Iron tablets', 'One tablet a day with food', 'tablets', 60, 1, current_date - 38, current_date + 500, :'sara')
ON CONFLICT (id) DO NOTHING;

-- ---------- Directory, tasks and deliveries ----------
INSERT INTO usra.counterparties (id, kind, name, area, channel, specialties, serves_children, travel_minutes, networks, network_checked) VALUES
  ('west-bay-family', 'clinic', 'West Bay Family Clinic (demo)', 'West Bay', 'online_booking', '{general_check_up,vaccination}', true, 24, '{}', current_date - 20),
  ('aspire-physio',   'clinic', 'Aspire Physio (demo)',          'Aspire',   'phone',          '{physiotherapy}',               false, 18, '{Doha Health Plus}', current_date - 20)
ON CONFLICT (id) DO NOTHING;
INSERT INTO usra.counterparty_slots (counterparty_id, starts_at, ends_at, taken_at)
SELECT 'west-bay-family', d + t, d + t + interval '30 minutes', CASE WHEN (extract(doy FROM d)::int + extract(hour FROM t)::int) % 3 = 0 THEN now() END
FROM generate_series(current_date + 1, current_date + 21, interval '1 day') AS d, (VALUES (time '09:30'), (time '11:30'), (time '16:30')) AS s(t)
WHERE extract(isodow FROM d) IN (7, 1, 2, 3, 4)
ON CONFLICT (counterparty_id, starts_at) DO NOTHING;

-- Layla's 12-month vaccines are coming up: Usra offers to book. Nothing is booked yet.
INSERT INTO usra.tasks (id, household_id, person_id, kind, title, need, counterparty_kind, due_by, created_by_user_id, created_at, updated_at) VALUES
  (pg_temp.demo_id('more:task:layla-vaccines'), :'hh', :'p_layla', 'booking', '12-month vaccines for Layla', '12-month vaccination visit', 'clinic', current_date + 21, :'sara', now() - interval '5 hours', now() - interval '5 hours')
ON CONFLICT (id) DO NOTHING;

-- Already finished: Mama's physiotherapy, arranged by phone after her yes.
INSERT INTO usra.tasks (id, household_id, person_id, kind, title, need, counterparty_kind, status, created_by_user_id, created_at, updated_at) VALUES
  (pg_temp.demo_id('more:task:mama-physio'), :'hh', :'p_mama', 'call', 'Physiotherapy for Mama', 'Weekly physiotherapy', 'clinic', 'done', :'mama', now() - interval '4 days', now() - interval '3 days')
ON CONFLICT (id) DO NOTHING;
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, result, created_at) VALUES
  (pg_temp.demo_id('more:action:mama-physio'), :'hh', :'p_mama', pg_temp.demo_id('more:task:mama-physio'), 'aspire-physio', 'phone', 'call', 'confirmed',
   '{"to": "aspire-physio", "ask": "a weekly morning slot for physiotherapy", "for": "Huda A.", "mention": ["Doha Health Plus"]}',
   ARRAY['Mama’s first name and initial', 'That she is insured with Doha Health Plus'], 'To arrange the rest of her knee sessions.',
   jsonb_build_object('starts_at', to_jsonb(current_date + 2 + time '10:00' AT TIME ZONE 'Asia/Qatar'), 'reference', 'ASP-2716', 'event_id', pg_temp.demo_id('more:event:mama-physio')),
   now() - interval '4 days')
ON CONFLICT (id) DO NOTHING;
INSERT INTO usra.approvals (id, household_id, person_id, action_id, payload_sha256, decision, discloses, approved_by_user_id, created_at)
SELECT pg_temp.demo_id('more:approval:mama-physio'), :'hh', :'p_mama', a.id, a.payload_sha256, 'approved', a.discloses, :'mama', now() - interval '4 days'
FROM usra.actions a WHERE a.id = pg_temp.demo_id('more:action:mama-physio')
ON CONFLICT DO NOTHING;
INSERT INTO usra.conversation_turns (household_id, action_id, direction, content, created_at)
SELECT :'hh', pg_temp.demo_id('more:action:mama-physio'), v.dir, v.txt, now() - interval '3 days' + v.after
FROM (VALUES
  ('out',  'Hello, this is Usra, an automated assistant calling for Huda A. She would like a weekly morning session for her knee. Do you have a regular slot?', interval '0 minutes'),
  ('in',   'Yes, 10 am is free every week with the same physiotherapist. Shall I hold it?', interval '1 minute'),
  ('out',  'Yes please, for her five remaining sessions. She is insured with Doha Health Plus.', interval '2 minutes'),
  ('in',   'Done. The reference is ASP-2716. Please ask her to wear comfortable shoes.', interval '3 minutes')
) AS v(dir, txt, after)
WHERE NOT EXISTS (SELECT 1 FROM usra.conversation_turns WHERE action_id = pg_temp.demo_id('more:action:mama-physio'));

INSERT INTO usra.deliveries (id, household_id, person_id, counterparty_id, title, order_ref, address_label, window_start, window_end, ordered_at, delivered_at, supply_id) VALUES
  (pg_temp.demo_id('more:delivery:layla-d'), :'hh', :'p_layla', 'wellcare-pharmacy', 'Vitamin D drops, 1 bottle', '#48251', 'Home',
   current_date + 3 + time '10:00', current_date + 3 + time '12:00', now() - interval '2 hours', NULL, pg_temp.demo_id('more:supply:layla-d'))
ON CONFLICT (id) DO NOTHING;
COMMIT;
