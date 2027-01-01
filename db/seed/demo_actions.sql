-- =============================================================================
-- Usra · demo directory, tasks and a delivery (FICTIONAL). Loaded after demo_history.sql.
-- No real clinic, pharmacy or optician: replies come from the server's simulator.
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

-- Start again: this file can be run on its own to reset the demo's tasks.
DELETE FROM usra.standing_orders WHERE household_id = :'hh';
DELETE FROM usra.approvals WHERE household_id = :'hh';
DELETE FROM usra.conversation_turns WHERE household_id = :'hh';
DELETE FROM usra.actions WHERE household_id = :'hh';
DELETE FROM usra.tasks WHERE household_id = :'hh';
DELETE FROM usra.deliveries WHERE household_id = :'hh';
DELETE FROM usra.counterparty_slots;
DELETE FROM usra.counterparties WHERE fictional;
DELETE FROM usra.timeline_events WHERE household_id = :'hh'
  AND (notes LIKE 'Booked by Usra.%' OR notes LIKE 'From his visit summary at Al Nakheel Paediatrics:%');

-- @refresh: the daily refresh of the live demo (server/src/demo-refresh.ts) runs only what is below this line.
INSERT INTO usra.counterparties (id, kind, name, area, channel, specialties, serves_children, travel_minutes, networks, network_checked) VALUES
  ('pearl-kids-dental',  'dentist',  'Pearl Kids Dental (demo)',     'Al Wakra',     'online_booking', '{paediatric_dentistry,dental_check_up}', true,  12, '{Doha Health Plus}', current_date - 20),
  ('al-waab-smile',      'dentist',  'Al Waab Smile Clinic (demo)',  'Al Waab',      'online_booking', '{dental_check_up}',                      true,   8, '{}',                  current_date - 20),
  ('doha-family-dental', 'dentist',  'Doha Family Dental (demo)',    'Bin Mahmoud',  'online_booking', '{dental_check_up,paediatric_dentistry}', true,  25, '{Doha Health Plus}', current_date - 20),
  ('al-wakra-fhc',       'clinic',   'Al Wakra Family Health Centre (demo)', 'Al Wakra', 'online_booking', '{general_check_up,vaccination,eye_check}', true, 10, '{Doha Health Plus}', current_date - 20),
  ('corniche-optics',    'optician', 'Corniche Optics (demo)',       'Corniche',     'whatsapp',       '{contact_lenses,glasses}',               true,  20, '{Doha Health Plus}', current_date - 20),
  ('pearl-hearing',      'hearing',  'Pearl Hearing Care (demo)',    'The Pearl',    'phone',          '{hearing_aid_service}',                  false, 22, '{Doha Health Plus}', current_date - 20),
  ('wellcare-pharmacy',  'pharmacy', 'Wellcare Pharmacy (demo)',     'Al Wakra',     'online_booking', '{delivery}',                             true,   6, '{Doha Health Plus}', current_date - 20)
ON CONFLICT (id) DO NOTHING;

-- Free times for the next three weeks, Sunday to Thursday. Some are already taken.
INSERT INTO usra.counterparty_slots (counterparty_id, starts_at, ends_at, taken_at)
SELECT c.id, d + t, d + t + interval '30 minutes',
       CASE WHEN (extract(doy FROM d)::int + extract(hour FROM t)::int + length(c.id)) % 3 = 0 THEN now() END
FROM usra.counterparties c,
     generate_series(current_date + 1, current_date + 21, interval '1 day') AS d,
     (VALUES (time '09:00'), (time '10:30'), (time '16:00'), (time '17:00')) AS s(t)
WHERE c.id IN ('pearl-kids-dental', 'al-waab-smile', 'doha-family-dental', 'al-wakra-fhc', 'wellcare-pharmacy')
  AND extract(isodow FROM d) IN (7, 1, 2, 3, 4)
ON CONFLICT (counterparty_id, starts_at) DO NOTHING;

-- Omar's dentist reminder, as filing his visit summary would leave it.
INSERT INTO usra.timeline_events (household_id, person_id, kind, title, notes, starts_at, all_day, created_by_user_id)
VALUES (:'hh', :'p_omar', 'reminder', 'Dental check-up (recommended)',
        'From his visit summary at Al Nakheel Paediatrics: “Dental check-up advised within 4 weeks.” Not booked yet.',
        current_date + 11, true, :'sara');

-- Usra offers to book it: places and times are found when Sara opens it. Nothing is booked yet.
INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, due_by, source_event_id, created_by_user_id)
SELECT :'hh', :'p_omar', 'booking', 'Dental check-up for Omar', 'Dental check-up', 'dentist', current_date + 11, e.id, :'sara'
FROM usra.timeline_events e WHERE e.person_id = :'p_omar' AND e.notes LIKE 'From his visit summary at Al Nakheel Paediatrics:%';

-- Sara's contact lenses: Corniche Optics asked for her insurance card. Waiting for her OK.
WITH t AS (
  INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, status, created_by_user_id, created_at)
  VALUES (:'hh', :'p_sara', 'share', 'Contact lenses for Sara', 'Monthly contact lenses with insurance pre-approval', 'optician', 'open', :'sara', now() - interval '3 hours')
  RETURNING id
), a AS (
  INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, created_at)
  SELECT :'hh', :'p_sara', t.id, 'corniche-optics', 'whatsapp', 'send_card', 'awaiting_approval',
         '{"to": "corniche-optics", "send": ["insurance_card_front", "insurance_card_back"], "for": "Sara A.", "insurer": "Doha Health Plus"}',
         ARRAY['Front and back of your insurance card'],
         'Corniche Optics needs it to ask Doha Health Plus for pre-approval of your lenses.', now() - interval '3 hours'
  FROM t RETURNING id
)
INSERT INTO usra.conversation_turns (household_id, action_id, direction, content, created_at)
SELECT :'hh', a.id, v.dir, v.txt, now() - v.ago FROM a, (VALUES
  ('note', 'You approved the first message. It shared your name, your lens request and your insurer''s name.', interval '3 hours'),
  ('out',  'Hello, this is Usra, messaging for Sara A. She''d like to reorder her monthly contact lenses, same prescription as March. Could you request pre-approval from Doha Health Plus?', interval '179 minutes'),
  ('in',   'Hi! Yes, we can. Please send a photo of her insurance card, front and back. Approval usually takes 1 to 2 days.', interval '174 minutes')
) AS v(dir, txt, ago);

-- Mama's hearing aid service: she lets Usra phone for her. The call is set for tomorrow at 11:00.
WITH t AS (
  INSERT INTO usra.tasks (household_id, person_id, kind, title, need, counterparty_kind, status, created_by_user_id)
  VALUES (:'hh', :'p_mama', 'call', 'Hearing aid service for Mama', 'Six-month hearing aid service', 'hearing', 'waiting', :'mama')
  RETURNING id
), a AS (
  INSERT INTO usra.actions (household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, scheduled_for)
  SELECT :'hh', :'p_mama', t.id, 'pearl-hearing', 'phone', 'call', 'approved',
         '{"to": "pearl-hearing", "ask": "a weekday morning slot for a hearing aid service", "for": "Huda A.", "mention": ["Doha Health Plus"]}',
         ARRAY['Mama’s first name and initial', 'That she is insured with Doha Health Plus'],
         'Her hearing aids are due for their six-month service.', current_date + 1 + time '11:00'
  FROM t RETURNING id, payload_sha256
)
INSERT INTO usra.approvals (household_id, person_id, action_id, payload_sha256, decision, discloses, approved_by_user_id, created_at)
SELECT :'hh', :'p_mama', a.id, a.payload_sha256, 'approved', ARRAY['Mama’s first name and initial', 'That she is insured with Doha Health Plus'], :'mama', now() - interval '1 day' FROM a;

-- Mama's tablets from Wellcare, on their way tomorrow afternoon.
INSERT INTO usra.deliveries (household_id, person_id, counterparty_id, title, order_ref, address_label, window_start, window_end, ordered_at, supply_id)
SELECT :'hh', :'p_mama', 'wellcare-pharmacy', 'Amlodipine 5 mg, 30 tablets', '#48213', 'Mama’s home',
       current_date + 1 + time '14:00', current_date + 1 + time '16:00', now() - interval '20 hours', s.id
FROM usra.supplies s WHERE s.person_id = :'p_mama' AND s.name = 'Amlodipine 5 mg';
COMMIT;
