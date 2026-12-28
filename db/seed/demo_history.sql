-- =============================================================================
-- Usra · demo family history (FICTIONAL), loaded after demo_family.sql.
-- Past records typed in by hand, so the record screens have something to show:
-- Omar's vaccination card, past visits and results for Sara and Mama.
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

-- Omar's vaccination card, copied in by Sara. Dates follow his age.
WITH omar AS (SELECT date_of_birth AS dob FROM usra.persons WHERE id = :'p_omar')
INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id, medical_field, occurred_on, approved_at)
SELECT :'hh', :'p_omar', 'immunisation_record', jsonb_build_object('label', v.label, 'details', v.details, 'place', v.place),
       'self_entered', :'sara', 'paediatrics', (omar.dob + v.age)::date, now() - interval '60 days'
FROM omar, (VALUES
  ('Hepatitis B, first dose',              'Batch noted on the card', 'Al Wakra Hospital (demo)', interval '0 days'),
  ('6-in-1 (DTaP-IPV-Hib-HepB), dose 1',   NULL, 'Al Wakra Family Health Centre (demo)', interval '2 months'),
  ('6-in-1 (DTaP-IPV-Hib-HepB), dose 2',   NULL, 'Al Wakra Family Health Centre (demo)', interval '4 months'),
  ('6-in-1 (DTaP-IPV-Hib-HepB), dose 3',   NULL, 'Al Wakra Family Health Centre (demo)', interval '6 months'),
  ('MMR, dose 1',                          NULL, 'Al Wakra Family Health Centre (demo)', interval '12 months'),
  ('MMR, dose 2',                          NULL, 'Al Wakra Family Health Centre (demo)', interval '18 months'),
  ('DTaP-IPV booster',                     NULL, 'Al Wakra Family Health Centre (demo)', interval '4 years 1 month')
) AS v(label, details, place, age);

INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id, medical_field, result_type, occurred_on, approved_at) VALUES
  (:'hh', :'p_omar', 'visit', '{"label": "Ear infection", "place": "Al Nakheel Paediatrics (demo)", "details": "Seen by Dr. Rana Haddad."}', 'self_entered', :'sara', 'ear_nose_throat', NULL, current_date - 140, now() - interval '139 days'),
  (:'hh', :'p_omar', 'test_result', '{"label": "Hearing test", "place": "Al Nakheel Paediatrics (demo)", "details": "Both ears tested."}', 'self_entered', :'sara', 'ear_nose_throat', 'hearing_test', current_date - 120, now() - interval '119 days'),
  (:'hh', :'p_sara', 'visit', '{"label": "Dental cleaning", "place": "Smile Dental Doha (demo)"}', 'self_entered', :'sara', 'dentistry', NULL, current_date - 75, now() - interval '74 days'),
  (:'hh', :'p_sara', 'test_result', '{"label": "Full blood count", "place": "Corniche Medical Laboratory (demo)", "details": "Sample taken in the morning."}', 'self_entered', :'sara', 'general', 'blood_test', current_date - 200, now() - interval '199 days'),
  (:'hh', :'p_sara', 'test_result', '{"label": "Eye test", "place": "Doha Optics (demo)", "details": "New prescription for contact lenses."}', 'self_entered', :'sara', 'ophthalmology', 'eye_test', current_date - 170, now() - interval '169 days'),
  (:'hh', :'p_sara', 'immunisation_record', '{"label": "Flu vaccine", "place": "Al Wakra Family Health Centre (demo)"}', 'self_entered', :'sara', 'general', NULL, current_date - 50, now() - interval '49 days'),
  (:'hh', :'p_mama', 'visit', '{"label": "Eye clinic visit", "place": "Doha Eye Clinic (demo)", "details": "Follow-up booked."}', 'self_entered', :'mama', 'ophthalmology', NULL, current_date - 30, now() - interval '29 days'),
  (:'hh', :'p_mama', 'test_result', '{"label": "Abdominal ultrasound", "place": "Pearl Family Clinic (demo)"}', 'self_entered', :'mama', 'gastroenterology', 'imaging', current_date - 400, now() - interval '399 days'),
  (:'hh', :'p_mama', 'test_result', '{"label": "ECG", "place": "Pearl Family Clinic (demo)"}', 'self_entered', :'mama', 'cardiology', 'heart_test', current_date - 95, now() - interval '94 days'),
  (:'hh', :'p_mama', 'condition', '{"name": "High blood pressure", "label": "High blood pressure"}', 'self_entered', :'mama', 'cardiology', NULL, NULL, now() - interval '300 days'),
  (:'hh', :'p_mama', 'immunisation_record', '{"label": "Flu vaccine", "place": "Pearl Family Clinic (demo)"}', 'self_entered', :'mama', 'general', NULL, current_date - 60, now() - interval '59 days');
COMMIT;
