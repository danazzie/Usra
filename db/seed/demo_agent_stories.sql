-- =============================================================================
-- Usra · examples for the six stories of migration 0014 (FICTIONAL). Loaded after demo_stories.sql.
-- Two insurance approvals at different steps, a repeat order that is on, one whose price went over its
-- limit, a stuck task handed to a person at Usra, and that person's demo account. Safe to run again.
-- The knee letter for Mama's insurance approval is with the other documents (server/src/demo-documents.ts).
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL TimeZone = 'Asia/Qatar';
\set sara '5a5a0000-0000-4000-8000-000000000001'
\set ops  '5a5a0000-0000-4000-8000-000000000003'
\set hh   '5a5a0000-0000-4000-8000-0000000000aa'
\set p_sara  '5a5a0000-0000-4000-8000-0000000000b1'
\set p_mama  '5a5a0000-0000-4000-8000-0000000000b3'
\set p_layla '5a5a0000-0000-4000-8000-0000000000b4'
CREATE OR REPLACE FUNCTION pg_temp.demo_id(name text) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT overlay(overlay(md5(name) placing '4' from 13) placing 'a' from 17)::uuid $$;

-- A person at Usra. Not in the family: they see only what the family hands over.
INSERT INTO usra.users (id, email, email_verified_at, display_name) VALUES (:'ops', 'operator@usra-demo.test', now(), 'Noor')
ON CONFLICT (id) DO UPDATE SET email = excluded.email, email_verified_at = excluded.email_verified_at, display_name = excluded.display_name;
INSERT INTO usra.operators (user_id) VALUES (:'ops') ON CONFLICT (user_id) DO NOTHING;
INSERT INTO usra.counterparties (id, kind, name, area, channel, specialties, serves_children, networks, network_checked) VALUES
  ('doha-health-plus', 'insurer', 'Doha Health Plus (demo)', 'Online', 'online_booking', '{}', true, '{}', current_date - 20)
ON CONFLICT (id) DO NOTHING;

-- Sara's iron tablets are nearly finished, so their repeat order is due.
UPDATE usra.supplies SET last_filled = current_date - 54 WHERE id = pg_temp.demo_id('more:supply:sara-iron');

INSERT INTO usra.tasks (id, household_id, person_id, kind, title, need, counterparty_kind, status, supply_id, created_by_user_id, created_at, updated_at)
SELECT pg_temp.demo_id('agent:task:' || v.key), :'hh', v.person::uuid, v.kind, v.title, v.need, v.other, v.status, s.id, :'sara', now() - v.ago, now() - v.ago + interval '10 minutes'
FROM (VALUES
  ('mama-mri',      :'p_mama',  'preapproval', 'Insurance approval: MRI of the right knee for Mama', 'MRI of the right knee', 'insurer',  'open', interval '90 minutes', NULL),
  ('layla-allergy', :'p_layla', 'preapproval', 'Insurance approval: Food allergy test for Layla',    'Food allergy test',     'insurer',  'open', interval '1 day',      NULL),
  ('mama-repeat',   :'p_mama',  'repeat',      'Repeat order: Amlodipine 5 mg for Mama',             'Amlodipine 5 mg',       'pharmacy', 'done', interval '20 days',    'Amlodipine 5 mg'),
  ('sara-repeat',   :'p_sara',  'repeat',      'Repeat order: Iron tablets for Sara',                'Iron tablets',          'pharmacy', 'done', interval '50 days',    'Iron tablets'),
  ('sara-iron',     :'p_sara',  'order',       'Iron tablets for Sara',                              'Iron tablets',          'pharmacy', 'open', interval '5 hours',    'Iron tablets')
) AS v(key, person, kind, title, need, other, status, ago, supply)
LEFT JOIN usra.supplies s ON s.person_id = v.person::uuid AND s.name = v.supply
ON CONFLICT (id) DO NOTHING;

-- IC5: Mama's request waits for a yes (hers or Sara's). Layla's was sent, and the insurer asked for the letter.
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, result, created_at)
SELECT pg_temp.demo_id('agent:action:' || v.key), :'hh', p.id, pg_temp.demo_id('agent:task:' || v.key), 'doha-health-plus', 'online_booking', 'preapproval', v.state,
       jsonb_build_object('action', 'request_preapproval', 'to', 'doha-health-plus', 'treatment', v.need, 'for', jsonb_build_object('name', p.display_name, 'date_of_birth', p.date_of_birth),
                          'insurance', jsonb_build_object('insurer', c.insurer_name, 'member_number', c.member_number)),
       ARRAY[p.display_name || '’s name and date of birth', 'The insurance card number, ending ' || right(replace(c.member_number, ' ', ''), 2), 'What the approval is for: ' || v.said],
       'Ask Doha Health Plus to approve ' || v.said || ' for ' || p.display_name || '.', v.result::jsonb, now() - v.ago
FROM (VALUES
  ('mama-mri',      :'p_mama',  'awaiting_approval', 'MRI of the right knee', 'MRI of the right knee', '{}', interval '90 minutes'),
  ('layla-allergy', :'p_layla', 'needs_family',      'Food allergy test',     'food allergy test',     '{"problem": "letter_needed", "reference": "PA-41877"}', interval '1 day')
) AS v(key, person, state, need, said, result, ago)
JOIN usra.persons p ON p.id = v.person::uuid JOIN usra.coverages c ON c.person_id = p.id AND c.status = 'active'
ON CONFLICT (id) DO NOTHING;

-- AP8: what was approved, once, for each repeat order.
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, result, created_at)
SELECT pg_temp.demo_id('agent:action:' || v.key), :'hh', s.person_id, pg_temp.demo_id('agent:task:' || v.key), 'wellcare-pharmacy', 'online_booking', 'repeat', 'confirmed',
       jsonb_build_object('action', 'repeat_order', 'to', 'wellcare-pharmacy', 'supply_id', s.id, 'item', s.name, 'pack', v.pack, 'price_limit', v.price, 'days_before', 7,
                          'for', jsonb_build_object('name', v.who), 'deliver_to', v.home),
       ARRAY[v.who || '’s name and date of birth', 'The medicine and pack: ' || s.name || ', ' || v.pack, 'The delivery address and your phone number'],
       'Order ' || s.name || ' for ' || v.who || ' again each time it runs low, up to QAR ' || v.price || ' a pack.', jsonb_build_object('next_on', v.next_on), now() - v.ago
FROM (VALUES
  ('mama-repeat', :'p_mama', 'Amlodipine 5 mg', '30 tablets', 32, 'Mama', 'Mama’s home', current_date + 26, interval '20 days'),
  ('sara-repeat', :'p_sara', 'Iron tablets',    '60 tablets', 30, 'Sara', 'Home',        current_date + 59, interval '50 days')
) AS v(key, person, item, pack, price, who, home, next_on, ago)
JOIN usra.supplies s ON s.person_id = v.person::uuid AND s.name = v.item
ON CONFLICT (id) DO NOTHING;

INSERT INTO usra.approvals (id, household_id, person_id, action_id, payload_sha256, decision, discloses, approved_by_user_id, created_at)
SELECT pg_temp.demo_id('agent:approval:' || v.key), :'hh', a.person_id, a.id, a.payload_sha256, 'approved', a.discloses, :'sara', a.created_at + interval '5 minutes'
FROM (VALUES ('layla-allergy'), ('mama-repeat'), ('sara-repeat')) AS v(key) JOIN usra.actions a ON a.id = pg_temp.demo_id('agent:action:' || v.key)
ON CONFLICT DO NOTHING;

INSERT INTO usra.standing_orders (id, household_id, person_id, supply_id, counterparty_id, item, pack, price_limit_qar, next_on, action_id, payload_sha256, approved_by_user_id, created_at)
SELECT pg_temp.demo_id('agent:standing:' || v.key), :'hh', a.person_id, (a.payload->>'supply_id')::uuid, a.counterparty_id, a.payload->>'item', a.payload->>'pack', (a.payload->>'price_limit')::numeric,
       (a.result->>'next_on')::date, a.id, a.payload_sha256, :'sara', a.created_at + interval '5 minutes'
FROM (VALUES ('mama-repeat'), ('sara-repeat')) AS v(key) JOIN usra.actions a ON a.id = pg_temp.demo_id('agent:action:' || v.key)
ON CONFLICT (id) DO NOTHING;

-- The iron tablets cost more now than Sara agreed to, so Usra asks instead of ordering.
INSERT INTO usra.actions (id, household_id, person_id, task_id, counterparty_id, channel, kind, state, payload, discloses, purpose, created_at)
SELECT pg_temp.demo_id('agent:action:sara-iron'), :'hh', a.person_id, pg_temp.demo_id('agent:task:sara-iron'), a.counterparty_id, 'online_booking', 'order', 'awaiting_approval',
       jsonb_build_object('action', 'order_refill', 'to', a.counterparty_id, 'supply_id', a.payload->'supply_id', 'item', a.payload->'item', 'pack', a.payload->'pack', 'price', 38,
                          'standing_order_id', pg_temp.demo_id('agent:standing:sara-repeat'), 'for', a.payload->'for', 'deliver_to', 'Home',
                          'agreed', jsonb_build_object('after', a.id, 'changes', jsonb_build_array(jsonb_build_object('what', 'Price', 'was', 'up to QAR 30', 'now', 'QAR 38')))),
       a.discloses, 'The price changed. Order Iron tablets for Sara, 60 tablets, QAR 38.', now() - interval '5 hours'
FROM usra.actions a WHERE a.id = pg_temp.demo_id('agent:action:sara-repeat')
ON CONFLICT (id) DO NOTHING;

INSERT INTO usra.conversation_turns (household_id, action_id, direction, content, created_at)
SELECT :'hh', a.id, v.dir, v.txt, a.created_at + v.after
FROM (VALUES
  ('layla-allergy', 'out',  'Pre-approval request for Layla: food allergy test. Member number ending 21.', interval '6 minutes'),
  ('layla-allergy', 'in',   'We have your request, number PA-41877. Before we can decide, please send the doctor’s letter that asks for it.', interval '7 minutes'),
  ('mama-repeat',   'note', 'Repeat order on: Amlodipine 5 mg, 30 tablets, up to QAR 32. Nothing has been sent to the pharmacy yet.', interval '6 minutes'),
  ('sara-repeat',   'note', 'Repeat order on: Iron tablets, 60 tablets, up to QAR 30. Nothing has been sent to the pharmacy yet.', interval '6 minutes'),
  ('sara-iron',     'note', 'This is outside the repeat order you approved, so nothing was ordered. Usra asks you first.', interval '1 second')
) AS v(key, dir, txt, after) JOIN usra.actions a ON a.id = pg_temp.demo_id('agent:action:' || v.key)
WHERE NOT EXISTS (SELECT 1 FROM usra.conversation_turns t WHERE t.action_id = a.id)
ORDER BY a.created_at + v.after;   -- the app shows them in the order they were saved

-- OP1: Sara asked for help with Layla's growth check, which is stuck.
INSERT INTO usra.task_handovers (id, household_id, person_id, task_id, note, asked_by_user_id, asked_at)
SELECT pg_temp.demo_id('agent:handover:layla-growth'), :'hh', t.person_id, t.id, 'Any morning next week works. After 9, please.', :'sara', now() - interval '5 hours'
FROM usra.tasks t WHERE t.id = pg_temp.demo_id('stories:task:layla-growth') AND t.status = 'open'
ON CONFLICT DO NOTHING;
COMMIT;
