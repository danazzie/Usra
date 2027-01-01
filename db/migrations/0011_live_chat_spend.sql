-- What the public demo's chat has spent on Claude, and its limits. One row per question sent to
-- Claude: no user, household or text. Kept apart from the usra schema, so the nightly refresh of
-- the demo family leaves it alone and a spending limit cannot be reset by using the app.
BEGIN;
CREATE SCHEMA usra_spend;
REVOKE ALL ON SCHEMA usra_spend FROM PUBLIC;

CREATE TABLE usra_spend.chat_calls (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  day        date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Qatar')::date,
  held_usd   numeric(10,6) NOT NULL CHECK (held_usd >= 0),      -- the most the call could cost, set aside before it
  cost_usd   numeric(10,6) CHECK (cost_usd >= 0),               -- what it did cost; null while running or unknown
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_calls_day_idx ON usra_spend.chat_calls (day);
REVOKE ALL ON usra_spend.chat_calls FROM PUBLIC;

-- Sets money aside for one question, or says which limit is reached. Calls queue on the lock, so
-- questions sent at the same moment cannot pass a limit together.
CREATE FUNCTION usra_spend.hold(p_usd numeric, p_daily integer, p_total_usd numeric, OUT call_id bigint, OUT reached text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, usra_spend AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('usra.chat_spend', 0));
  IF (SELECT coalesce(sum(coalesce(c.cost_usd, c.held_usd)), 0) FROM usra_spend.chat_calls c) + p_usd > p_total_usd THEN
    reached := 'total';
  ELSIF (SELECT count(*) FROM usra_spend.chat_calls c WHERE c.day = (now() AT TIME ZONE 'Asia/Qatar')::date) >= p_daily THEN
    reached := 'daily';
  ELSE
    INSERT INTO usra_spend.chat_calls (held_usd) VALUES (p_usd) RETURNING id INTO call_id;
  END IF;
END $$;

-- Replaces what was set aside with the real cost, once.
CREATE FUNCTION usra_spend.settle(p_call_id bigint, p_usd numeric) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, usra_spend AS $$
  UPDATE usra_spend.chat_calls SET cost_usd = p_usd WHERE id = p_call_id AND cost_usd IS NULL;
$$;

REVOKE ALL ON FUNCTION usra_spend.hold(numeric, integer, numeric), usra_spend.settle(bigint, numeric) FROM PUBLIC;
GRANT USAGE ON SCHEMA usra_spend TO usra_app;
GRANT EXECUTE ON FUNCTION usra_spend.hold(numeric, integer, numeric), usra_spend.settle(bigint, numeric) TO usra_app;
COMMIT;
