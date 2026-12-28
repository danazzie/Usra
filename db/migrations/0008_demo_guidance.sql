-- =============================================================================
-- 0008 · Demo prevention guidance (milestone 6: RM3–5).
-- Guidance normally needs a named clinician's sign-off (status 'approved').
-- For the competition demo, rules copied from Qatar's published schedules may be
-- stored as 'demo': they work like approved rules, but can never carry a
-- clinician's name, and the app labels them "Demo: not yet reviewed by a clinician".
-- Before real families use Usra: retire every 'demo' rule and add approved ones.
-- =============================================================================
BEGIN;

ALTER TABLE usra.guidance_rules
  DROP CONSTRAINT guidance_rules_status_check,
  ADD CONSTRAINT guidance_rules_status_check CHECK (status IN ('draft', 'demo', 'approved', 'retired')),
  DROP CONSTRAINT guidance_rules_signed_off,
  ADD CONSTRAINT guidance_rules_signed_off CHECK (
    CASE status WHEN 'draft' THEN true
                WHEN 'demo' THEN num_nonnulls(approved_by, approved_at) = 0   -- never looks signed off
                ELSE num_nonnulls(approved_by, approved_at) = 2 END);

-- Demo rules are frozen like approved ones: they can only be retired.
CREATE OR REPLACE FUNCTION usra.guidance_rules_freeze_approved() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'draft' THEN RETURN NEW; END IF;
  IF OLD.status IN ('approved', 'demo') AND NEW.status = 'retired'
     AND to_jsonb(NEW) - 'status' = to_jsonb(OLD) - 'status' THEN RETURN NEW; END IF;
  RAISE EXCEPTION USING ERRCODE = 'UQ008', MESSAGE = 'published guidance can only be retired; add a new version';
END $$;

-- The matching rule, unchanged except that demo rules count.
CREATE OR REPLACE FUNCTION usra.guidance_due_on(p_rule_id uuid, p_person_id uuid, p_today date)
RETURNS TABLE (due_on date, passport_fact_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT d.due_on, CASE WHEN d.counted THEN f.id END
  FROM usra.guidance_rules r
  JOIN usra.persons p ON p.id = p_person_id
  CROSS JOIN LATERAL (SELECT (p.date_of_birth + make_interval(months => r.from_age_months))::date AS eligible_on) a
  LEFT JOIN LATERAL (
    SELECT pf.id, pf.occurred_on FROM usra.passport_facts pf
    WHERE pf.person_id = p.id AND pf.status = 'active' AND pf.prevention_code = r.prevention_code
    ORDER BY pf.occurred_on DESC NULLS LAST, pf.id LIMIT 1) f ON true
  CROSS JOIN LATERAL (SELECT
    CASE WHEN f.id IS NULL AND r.kind <> 'booster' THEN a.eligible_on
         WHEN f.id IS NOT NULL AND r.kind <> 'vaccine' THEN (f.occurred_on + make_interval(months => r.interval_months))::date
    END AS due_on,
    f.id IS NOT NULL AS counted) d
  WHERE r.id = p_rule_id AND r.status IN ('approved', 'demo') AND r.effective_from <= p_today
    AND p.archived_at IS NULL
    AND p.residence_country = r.country_code
    AND (r.sex IS NULL OR p.sex = r.sex)
    AND p_today >= a.eligible_on
    AND (r.until_age_months IS NULL OR p_today < (p.date_of_birth + make_interval(months => r.until_age_months))::date)
    AND d.due_on IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION usra.guidance_due(p_until date, p_limit integer DEFAULT 500)
RETURNS TABLE (guidance_rule_id uuid, kind text, household_id uuid, person_id uuid, passport_fact_id uuid, due_on date, act_as_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, usra
AS $$
  SELECT r.id, r.kind, p.household_id, p.id, g.passport_fact_id, g.due_on, coalesce(p.user_id, p.managed_by_user_id)
  FROM usra.guidance_rules r
  JOIN usra.persons p ON p.residence_country = r.country_code AND p.archived_at IS NULL
  CROSS JOIN LATERAL usra.guidance_due_on(r.id, p.id, current_date) g
  WHERE r.status IN ('approved', 'demo') AND g.due_on <= p_until
    AND NOT EXISTS (SELECT 1 FROM usra.reminders m
                    WHERE m.person_id = p.id AND m.guidance_rule_id = r.id AND m.due_on = g.due_on
                      AND m.passport_fact_id IS NOT DISTINCT FROM g.passport_fact_id)
  ORDER BY g.due_on, p.id, r.id
  LIMIT p_limit
$$;

COMMIT;
