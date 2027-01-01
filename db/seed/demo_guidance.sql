-- =============================================================================
-- Usra · DEMO prevention guidance for Qatar (status 'demo': no clinician has
-- reviewed it). A part of the published schedules, copied as written:
--   Ministry of Public Health, national immunization schedule (Recommended Immunization)
--   PHCC Breast Cancer Screening and Bowel Cancer Screening pages
-- Also tags Omar's vaccination card and adds Mama's last breast screening (demo).
-- Can be run again: it replaces the demo rules.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL TimeZone = 'Asia/Qatar';
\set sara '5a5a0000-0000-4000-8000-000000000001'
\set mama '5a5a0000-0000-4000-8000-000000000002'
\set hh   '5a5a0000-0000-4000-8000-0000000000aa'
\set p_omar '5a5a0000-0000-4000-8000-0000000000b2'
\set p_mama '5a5a0000-0000-4000-8000-0000000000b3'
\set moph 'https://www.moph.gov.qa/english/OurServices/eservices/Pages/Baby-Immunization%E2%80%8B%E2%80%8B.aspx'

DELETE FROM usra.reminders WHERE guidance_rule_id IN (SELECT id FROM usra.guidance_rules WHERE status = 'demo');
DELETE FROM usra.guidance_rules WHERE status = 'demo';
-- Undo what a run-through added (archived, like "Take out of the record").
UPDATE usra.passport_facts SET status = 'archived', archived_at = now()
WHERE household_id = :'hh' AND status = 'active' AND origin = 'self_entered'
  AND ((person_id = :'p_omar' AND prevention_code = 'varicella_2') OR (person_id = :'p_mama' AND prevention_code = 'bowel_screening'));

INSERT INTO usra.prevention_items (code, kind, display_name) VALUES
  ('hepatitis_b_birth', 'vaccine', 'Hepatitis B at birth'),
  ('hexa_1', 'vaccine', '6-in-1 vaccine, dose 1'), ('hexa_2', 'vaccine', '6-in-1 vaccine, dose 2'), ('hexa_3', 'vaccine', '6-in-1 vaccine, dose 3'),
  ('mmr_1', 'vaccine', 'MMR, dose 1'), ('mmr_2', 'vaccine', 'MMR, dose 2'),
  ('varicella_1', 'vaccine', 'Chickenpox (varicella), dose 1'), ('varicella_2', 'vaccine', 'Chickenpox (varicella), dose 2'),
  ('dtap_ipv_booster', 'vaccine', 'DTaP-IPV booster'),
  ('hpv', 'vaccine', 'HPV vaccine'), ('tdap_teen', 'vaccine', 'Tdap booster'),
  ('influenza', 'vaccine', 'Flu vaccine'),
  ('breast_screening', 'check_up', 'Breast screening (mammogram)'),
  ('bowel_screening', 'check_up', 'Bowel screening (FIT kit)')
ON CONFLICT (code) DO NOTHING;

INSERT INTO usra.guidance_rules (country_code, kind, prevention_code, title, description, source_name, source_url,
                                 sex, from_age_months, until_age_months, interval_months, effective_from, status) VALUES
  ('QA', 'vaccine', 'hepatitis_b_birth', 'Hepatitis B at birth', 'Given at birth, with BCG.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 0, 216, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'hexa_1', '6-in-1 vaccine, dose 1', 'Given at 2 months. Protects against hepatitis B, diphtheria, tetanus, whooping cough, Hib and polio.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 2, 84, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'hexa_2', '6-in-1 vaccine, dose 2', 'Given at 4 months.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 4, 84, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'hexa_3', '6-in-1 vaccine, dose 3', 'Given at 6 months.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 6, 84, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'mmr_1', 'MMR, dose 1', 'Measles, mumps and rubella. Given at 12 months.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 12, 216, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'mmr_2', 'MMR, dose 2', 'Given at 18 months.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 18, 216, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'varicella_1', 'Chickenpox (varicella), dose 1', 'Given at 12 months.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 12, 216, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'varicella_2', 'Chickenpox (varicella), dose 2', 'Given at 18 months.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 18, 216, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'dtap_ipv_booster', 'DTaP-IPV booster', 'Diphtheria, tetanus, whooping cough and polio booster. Given at 4 to 6 years.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 48, 84, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'hpv', 'HPV vaccine', 'Given at 11 to 14 years: 2 doses, 6 months apart.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 132, 180, NULL, '2026-01-01', 'demo'),
  ('QA', 'vaccine', 'tdap_teen', 'Tdap booster', 'Given at 13 to 18 years.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 156, 228, NULL, '2026-01-01', 'demo'),
  ('QA', 'booster', 'influenza', 'Flu vaccine', 'Highly recommended every year during flu season for anyone 6 months and older.', 'Ministry of Public Health, Qatar: national immunization schedule', :'moph', NULL, 6, NULL, 12, '2026-01-01', 'demo'),
  ('QA', 'check_up', 'breast_screening', 'Breast screening (mammogram)', 'For women aged 45 to 69 with no symptoms. The Ministry of Public Health recommends it every three years.', 'Primary Health Care Corporation (PHCC): Breast Cancer Screening', 'https://www.phcc.gov.qa/clinics-and-services/browse-by-category/screening-detection/breast-cancer-screening', 'female', 540, 840, 36, '2026-01-01', 'demo'),
  ('QA', 'check_up', 'bowel_screening', 'Bowel screening (FIT kit)', 'For people aged 50 to 74 with no symptoms: a home test for hidden blood in the stool. The Ministry of Public Health recommends it every two years.', 'Primary Health Care Corporation (PHCC): Bowel Cancer Screening', 'https://www.phcc.gov.qa/clinics-and-services/browse-by-category/screening-detection/bowel-cancer-screening', NULL, 600, 900, 24, '2026-01-01', 'demo');

-- @refresh: the daily refresh of the live demo (server/src/demo-refresh.ts) runs only what is below this line.
-- Omar's card: say which entries these are, and add his first chickenpox dose (demo). Dose 2 is not on his card.
UPDATE usra.passport_facts f SET prevention_code = v.code
FROM (VALUES ('Hepatitis B, first dose', 'hepatitis_b_birth'), ('6-in-1 (DTaP-IPV-Hib-HepB), dose 1', 'hexa_1'),
             ('6-in-1 (DTaP-IPV-Hib-HepB), dose 2', 'hexa_2'), ('6-in-1 (DTaP-IPV-Hib-HepB), dose 3', 'hexa_3'),
             ('MMR, dose 1', 'mmr_1'), ('MMR, dose 2', 'mmr_2'), ('DTaP-IPV booster', 'dtap_ipv_booster')) AS v(label, code)
WHERE f.person_id = :'p_omar' AND f.kind = 'immunisation_record' AND f.value->>'label' = v.label;
UPDATE usra.passport_facts SET prevention_code = 'influenza'
WHERE household_id = :'hh' AND kind = 'immunisation_record' AND value->>'label' = 'Flu vaccine' AND prevention_code IS NULL;

INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id, medical_field, prevention_code, occurred_on, approved_at)
SELECT :'hh', :'p_omar', 'immunisation_record', '{"label": "Chickenpox (varicella), dose 1", "place": "Al Wakra Family Health Centre (demo)"}',
       'self_entered', :'sara', 'paediatrics', 'varicella_1', (date_of_birth + interval '12 months')::date, now() - interval '60 days'
FROM usra.persons WHERE id = :'p_omar'
  AND NOT EXISTS (SELECT 1 FROM usra.passport_facts WHERE person_id = :'p_omar' AND prevention_code = 'varicella_1');

-- Mama's last mammogram, 30 months ago (demo). No bowel screening is recorded.
INSERT INTO usra.passport_facts (household_id, person_id, kind, value, origin, approved_by_user_id, medical_field, prevention_code, occurred_on, approved_at)
SELECT :'hh', :'p_mama', 'check_up', '{"label": "Breast screening (mammogram)", "place": "Al Wakra Health Centre screening unit (demo)"}',
       'self_entered', :'mama', 'general', 'breast_screening', (current_date - interval '30 months')::date, now() - interval '30 months'
WHERE NOT EXISTS (SELECT 1 FROM usra.passport_facts WHERE person_id = :'p_mama' AND prevention_code = 'breast_screening');
COMMIT;
