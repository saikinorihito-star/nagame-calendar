-- Manual integration only. The operator supplies the existing credential verifier
-- nagame_private.market_reader(text) -> uuid (NULL for invalid/revoked codes).
BEGIN;
CREATE TABLE nagame_private.market_attempt (
  attempt_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reader_id uuid NOT NULL,
  session_date date NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  outcome text CHECK (outcome IN ('acquire_failed','verified_insert_rejected','unknown','saved')),
  CHECK ((finished_at IS NULL) = (outcome IS NULL)),
  CHECK (finished_at >= started_at)
);
CREATE INDEX ON nagame_private.market_attempt(reader_id,session_date,attempt_id DESC);
REVOKE ALL ON nagame_private.market_attempt FROM PUBLIC, anon, authenticated;
ALTER TABLE nagame_private.market_attempt ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.nagame_read_market_outcome(read_code text,session_date date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('date',a.session_date,'finished_at',a.finished_at,
    'stage',CASE a.outcome WHEN 'acquire_failed' THEN 'acquire_or_validate'
                           WHEN 'verified_insert_rejected' THEN 'cloud_insert' END,
    'result',CASE a.outcome WHEN 'acquire_failed' THEN 'failed'
                            WHEN 'verified_insert_rejected' THEN 'rejected' END,
    'verified_all_three',a.outcome='verified_insert_rejected')
  FROM nagame_private.market_attempt AS a
  WHERE a.reader_id=nagame_private.market_reader($1) AND a.session_date=$2
  ORDER BY a.attempt_id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.nagame_read_market_outcome(text,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nagame_read_market_outcome(text,date) TO anon,authenticated;
COMMIT;
