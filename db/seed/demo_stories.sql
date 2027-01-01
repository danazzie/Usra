-- =============================================================================
-- Usra · examples for the ten stories of migration 0013 (FICTIONAL). Loaded after demo_more.sql.
-- A booking to move or cancel, a clinic that answered with a different time, a reorder to approve,
-- one task finished and one stuck, and questions for the next visit. Safe to run again.
-- Times are picked by date, not by what is still free, so every refresh gives the same family.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL TimeZone = 'Asia/Qatar';
\set sara '5a5a0000-0000-4000-8000-000000000001'
\set hh   '5a5a0000-0000-4000-8000-0000000000aa'
\set p_sara  '5a5a0000-0000-4000-8000-0000000000b1'
\set p_omar  '5a5a0000-0000-4000-8000-0000000000b2'
\set p_mama  '5a5a0000-0000-4000-8000-0000000000b3'
\set p_layla '5a5a0000-0000-4000-8000-0000000000b4'
CREATE OR REPLACE FUNCTION pg_temp.demo_id(name text) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT overlay(overlay(md5(name) placing '4' from 13) placing 'a' from 17)::uuid $$;
-- The first working day (Sunday to Thursday) at least n days from now.
CREATE OR REPLACE FUNCTION pg_temp.working_day(n int) RETURNS date LANGUAGE sql STABLE AS
$$ SELECT min(d)::date FROM generate_series(current_date + n, current_date + n + 3, interval '1 day') d WHERE extract(isodow FROM d) NOT IN (5, 6) $$;

INSERT INTO usra.counterparties (id, kind, name, area, channel, specialties, serves_children, travel_minutes, networks, network_checked) VALUES
  ('corniche-lab', 'lab', 'Corniche Medical Laboratory (demo)', 'Corniche', 'online_booking', '{blood_tests}', true, 20, '{Doha Health Plus}', current_date - 20)
ON CONFLICT (id) DO NOTHING;
INSERT INTO usra.counterparty_slots (counterparty_id, starts_at, ends_at)
SELECT 'corniche-lab', d + t, d + t + interval '15 minutes'
FROM generate_series(current_date + 1, current_date + 21, interval '1 day') AS d, (VALUES (time '07:30'), (time '08:15'), (time '09:00')) AS s(t)
ON CONFLICT (counterparty_id, starts_at) DO NOTHING;

-- Tasks ------------------------------------------------------------------------
INSERT INTO usra.tasks (id, household_id, person_id, kind, title, need, counterparty_kind, status, supply_id, created_by_user_id, created_at, updated_at) VALUES
  (pg_temp.demo_id('stories:task:omar-eyes'),    :'hh', :'p_omar',  'booking', 'Eyesight check for Omar',     'Eyesight check',       'clinic',   'done', NULL, :'sara', now() - interval '9 days', now() - interval '9 days'),
  (pg_temp.demo_id('stories:task:sara-skin'),    :'hh', :'p_sara',  'booking', 'Skin check for Sara',         'Skin check',           'clinic',   'open', NULL, :'sara', now() - interval '4 hours', now() - interval '3 hours'),
  (pg_temp.demo_id('stories:task:omar-inhaler'), :'hh', :'p_omar',  'order',   'Blue reliever inhaler for Omar', 'Blue reliever inhaler', 'pharmacy', 'open', pg_temp.demo_id('more:supply:omar-inhaler'), :'sara', now() - interval '2 hours', now() - interval '2 hours'),
  (pg_temp.demo_id('stories:task:mama-bloods'),  :'hh', :'p_mama',  'booking', 'Fasting blood test for Mama', 'Fasting blood test',   'lab',      'done', NULL, :'sara', now() - interval '1 day', now() - interval '20 hours'),
  (pg_temp.demo_id('stories:task:layla-growth'),:'hh', :'p_layla', 'booking', 'Growth check for Layla',     'Growth check',        'clinic',   'open', NULL, :'sara', now() - interval '7 hours', now() - interval '6 hours')
ON CONFLICT (id) DO NOTHING;

-- Omar's eyesight check: Usra booked it, so Sara can move or cancel it from the calendar.
INSERT INTO usra.timeline_events (id, household_id, person_id, kind, title, notes, location, starts_at, ends_at, next_occurrence_at, status, created_by_user_id)
SELECT pg_temp.demo_id('stories:event:omar-eyes'), :'hh', :'p_omar', 'appointment', 'Eyesight check', 'Booked by Usra. Reference WAK-5138.', 'Al Wakra Family Health Centre (demo)',
       d + time '16:00', d + time '16:30', d + time '16:00', 'scheduled', :'sara'
FROM pg_temp.working_day(6) AS d ON CONFLICT (id) DO NOTHING;

INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, result, created_at)
SELECT pg_temp.demo_id('stories:action:omar-eyes'), :'hh', :'p_omar', pg_temp.demo_id('stories:task:omar-eyes'), 'al-wakra-fhc', 'online_booking', 'book', 'confirmed',
       jsonb_build_object('action', 'book_appointment', 'to', 'al-wakra-fhc', 'need', 'Eyesight check', 'for', jsonb_build_object('name', 'Omar'), 'starts_at', to_jsonb(s.starts_at), 'slot_id', s.id),
       ARRAY['Omar’s name and date of birth'], 'Book an eyesight check for Omar.',
       jsonb_build_object('reference', 'WAK-5138', 'event_id', pg_temp.demo_id('stories:event:omar-eyes'), 'starts_at', to_jsonb(s.starts_at), 'bring', jsonb_build_array('Arrive 10 minutes early', 'His glasses, if he has them', 'Insurance card')),
       now() - interval '9 days'
FROM usra.counterparty_slots s WHERE s.counterparty_id = 'al-wakra-fhc' AND s.starts_at = pg_temp.working_day(6) + time '16:00'
ON CONFLICT (id) DO NOTHING;

-- Mama's blood test, arranged by Sara because Mama lets her. Mama sees who did it.
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, result, created_at)
SELECT pg_temp.demo_id('stories:action:mama-bloods'), :'hh', :'p_mama', pg_temp.demo_id('stories:task:mama-bloods'), 'corniche-lab', 'online_booking', 'book', 'confirmed',
       jsonb_build_object('action', 'book_appointment', 'to', 'corniche-lab', 'need', 'Fasting blood test', 'for', jsonb_build_object('name', 'Mama'), 'starts_at', to_jsonb(s.starts_at), 'slot_id', s.id),
       ARRAY['Mama’s name and date of birth', 'That she is insured with Doha Health Plus'], 'Book the fasting blood test for Mama.',
       jsonb_build_object('reference', 'COR-3307', 'event_id', pg_temp.demo_id('more:event:mama-bloods'), 'starts_at', to_jsonb(s.starts_at), 'bring', jsonb_build_array('Nothing to eat from 10 pm the night before. Water is fine.', 'ID card and insurance card')),
       now() - interval '1 day'
FROM usra.counterparty_slots s WHERE s.counterparty_id = 'corniche-lab' AND s.starts_at = current_date + 12 + time '07:30'
ON CONFLICT (id) DO NOTHING;

-- Sara's skin check: she approved 11:30, the clinic answered 11:45 and a price. Nothing is booked until she says yes again.
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, result, created_at)
SELECT pg_temp.demo_id('stories:action:sara-skin'), :'hh', :'p_sara', pg_temp.demo_id('stories:task:sara-skin'), 'west-bay-family', 'online_booking', 'book', 'failed',
       jsonb_build_object('action', 'book_appointment', 'to', 'west-bay-family', 'need', 'Skin check', 'for', jsonb_build_object('name', 'Sara'), 'starts_at', to_jsonb(s.starts_at), 'slot_id', s.id),
       ARRAY['Sara’s name and date of birth'], 'Book a skin check for Sara.',
       jsonb_build_object('problem', 'clinic_changed', 'replaced_by', pg_temp.demo_id('stories:action:sara-skin-2')), now() - interval '4 hours'
FROM usra.counterparty_slots s WHERE s.counterparty_id = 'west-bay-family' AND s.starts_at = pg_temp.working_day(5) + time '11:30'
ON CONFLICT (id) DO NOTHING;
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, created_at)
SELECT pg_temp.demo_id('stories:action:sara-skin-2'), :'hh', :'p_sara', a.task_id, a.counterparty_id, a.channel, 'book', 'awaiting_approval',
       a.payload || jsonb_build_object('starts_at', to_jsonb(w.day + time '11:45' AT TIME ZONE 'Asia/Qatar'), 'price', 'QAR 200', 'agreed', jsonb_build_object('after', a.id, 'changes', jsonb_build_array(
         jsonb_build_object('what', 'Time', 'was', w.said || '11:30 am', 'now', w.said || '11:45 am'),
         jsonb_build_object('what', 'Price', 'was', 'None given', 'now', 'QAR 200, paid at the clinic')))),
       a.discloses, 'West Bay Family Clinic changed the time and the price. Book the skin check for Sara, ' || w.said || '11:45 am, QAR 200.', now() - interval '3 hours'
FROM usra.actions a, (SELECT d AS day, to_char(d, 'Dy FMDD Mon, ') AS said FROM pg_temp.working_day(5) AS d) w
WHERE a.id = pg_temp.demo_id('stories:action:sara-skin')
ON CONFLICT (id) DO NOTHING;

-- Omar's inhaler: the same pack as last time, ready to order.
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, created_at) VALUES
  (pg_temp.demo_id('stories:action:omar-inhaler'), :'hh', :'p_omar', pg_temp.demo_id('stories:task:omar-inhaler'), 'wellcare-pharmacy', 'online_booking', 'order', 'awaiting_approval',
   jsonb_build_object('action', 'order_refill', 'to', 'wellcare-pharmacy', 'supply_id', pg_temp.demo_id('more:supply:omar-inhaler'), 'item', 'Blue reliever inhaler', 'pack', '1 inhaler', 'for', jsonb_build_object('name', 'Omar'), 'deliver_to', 'Home'),
   ARRAY['Omar’s name and date of birth', 'The medicine and pack: Blue reliever inhaler, 1 inhaler', 'The delivery address and your phone number'], 'Order Blue reliever inhaler for Omar from Wellcare Pharmacy.', now() - interval '2 hours')
ON CONFLICT (id) DO NOTHING;

-- Layla's growth check is stuck: the time went while the request was on its way.
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, result, created_at)
SELECT pg_temp.demo_id('stories:action:layla-growth'), :'hh', :'p_layla', pg_temp.demo_id('stories:task:layla-growth'), 'al-wakra-fhc', 'online_booking', 'book', 'needs_family',
       jsonb_build_object('action', 'book_appointment', 'to', 'al-wakra-fhc', 'need', 'Growth check', 'for', jsonb_build_object('name', 'Layla'), 'starts_at', to_jsonb(s.starts_at), 'slot_id', s.id),
       ARRAY['Layla’s name and date of birth'], 'Book a growth check for Layla.', '{"problem": "slot_taken"}', now() - interval '7 hours'
FROM usra.counterparty_slots s WHERE s.counterparty_id = 'al-wakra-fhc' AND s.starts_at = pg_temp.working_day(3) + time '10:30'
ON CONFLICT (id) DO NOTHING;

UPDATE usra.counterparty_slots SET taken_at = coalesce(taken_at, now())
WHERE (counterparty_id = 'al-wakra-fhc' AND starts_at IN (pg_temp.working_day(6) + time '16:00', pg_temp.working_day(3) + time '10:30'))
   OR (counterparty_id = 'corniche-lab' AND starts_at = current_date + 12 + time '07:30');
UPDATE usra.counterparty_slots SET taken_at = NULL WHERE counterparty_id = 'west-bay-family' AND starts_at = pg_temp.working_day(5) + time '11:30';

-- Who said yes, and to exactly what.
INSERT INTO usra.approvals (id, household_id, person_id, action_id, payload_sha256, decision, discloses, approved_by_user_id, created_at)
SELECT pg_temp.demo_id('stories:approval:' || v.key), :'hh', a.person_id, a.id, a.payload_sha256, 'approved', a.discloses, :'sara', a.created_at + interval '5 minutes'
FROM (VALUES ('omar-eyes'), ('mama-bloods'), ('sara-skin'), ('layla-growth')) AS v(key) JOIN usra.actions a ON a.id = pg_temp.demo_id('stories:action:' || v.key)
ON CONFLICT DO NOTHING;

INSERT INTO usra.conversation_turns (household_id, action_id, direction, content, created_at)
SELECT :'hh', a.id, v.dir, v.txt, a.created_at + v.after
FROM (VALUES
  ('omar-eyes',     'out',  'Booking request to Al Wakra Family Health Centre: Eyesight check for Omar.', interval '6 minutes'),
  ('omar-eyes',     'in',   'Confirmed. Reference WAK-5138. Please arrive 10 minutes early and bring his glasses, if he has them, and the insurance card.', interval '7 minutes'),
  ('mama-bloods',   'out',  'Booking request to Corniche Medical Laboratory: Fasting blood test for Mama.', interval '6 minutes'),
  ('mama-bloods',   'in',   'Confirmed. Reference COR-3307. Nothing to eat from 10 pm the night before, water is fine. Please bring her ID card and insurance card.', interval '7 minutes'),
  ('sara-skin',     'out',  'Booking request to West Bay Family Clinic: Skin check for Sara, 11:30 am.', interval '6 minutes'),
  ('sara-skin',     'in',   'We can see Sara that day, but at 11:45 am, not 11:30 am. The visit costs QAR 200, paid at the clinic. Shall we book it?', interval '7 minutes'),
  ('sara-skin',     'note', 'This is not what was approved. Nothing was booked: Usra asks you again.', interval '8 minutes'),
  ('layla-growth', 'out',  'Booking request to Al Wakra Family Health Centre: Growth check for Layla.', interval '6 minutes'),
  ('layla-growth', 'in',   'Sorry, that time has just been taken. Would another time suit?', interval '7 minutes')
) AS v(key, dir, txt, after) JOIN usra.actions a ON a.id = pg_temp.demo_id('stories:action:' || v.key)
WHERE NOT EXISTS (SELECT 1 FROM usra.conversation_turns t WHERE t.action_id = a.id);

-- The physiotherapist asked for comfortable shoes: show it before the visit too.
UPDATE usra.actions SET result = result || '{"bring": ["Comfortable shoes"]}' WHERE id = pg_temp.demo_id('more:action:mama-physio');

-- Questions Sara wants to ask at Layla's skin review.
INSERT INTO usra.visit_questions (id, household_id, person_id, timeline_event_id, question, created_by_user_id, created_at)
SELECT pg_temp.demo_id('stories:question:' || v.key), :'hh', :'p_layla', e.id, v.txt, :'sara', now() - v.ago
FROM (VALUES ('layla-1', 'How long should we keep using the moisturiser?', interval '2 days'), ('layla-2', 'Can she go swimming?', interval '1 day')) AS v(key, txt, ago),
     usra.timeline_events e WHERE e.id = pg_temp.demo_id('more:event:layla-ointment')
ON CONFLICT (id) DO NOTHING;
COMMIT;
